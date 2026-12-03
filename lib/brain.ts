/**
 * One caller turn, start to finish:
 *   1. Safety check in plain code, before any AI.
 *   2. Reply: the model talks and uses our tools.
 *   3. Notes: a second, smaller model reads the same words and fills in the
 *      job details beside the call, so note-taking never slows the reply.
 * Every step is saved to the call log.
 */
import { createHash } from "node:crypto";
import { gateway, generateText, isStepCount, jsonSchema, Output, streamText, tool } from "ai";
import type { GatewayProviderOptions } from "@ai-sdk/gateway";
import { z } from "zod";
import { fireAlert } from "./alerts";
import { buildInstructions, GREETING, OLD_GREETINGS } from "./prompt";
import { checkAddress, respell, sameAddressRoughly, spelledOut, spellsStreet } from "./address";
import { claimsBooked, claimsChanged, firstNameHeard, inSpanish, isEcho, isQuietNote, repeatedQuestion, neverAsked, withAccessOnFile, promisesCallback, promisesNote, wantsChange } from "./checks";
import { ALL_SAFETY_SCRIPTS, clearYes, DANGER_SCRIPT, DANGER_SCRIPT_ES, detectDanger, digitSpeaker, ISSUE_TYPES, phoneDigits, rateUrgency, sayDigits, seasonMismatch, heardZip, scriptKind, serviceArea, type Danger, unsayDigits } from "./rules";
import { sql } from "./db";
import * as fsm from "./servicetitan";
import * as store from "./store";

export const REPLY_MODEL = process.env.REPLY_MODEL || "openai/gpt-4.1";
const NOTES_MODEL = process.env.NOTES_MODEL || "openai/gpt-5.4-mini";
/** A different provider, tried by the gateway if the reply model is down. */
const FALLBACK_MODEL = process.env.FALLBACK_MODEL || "anthropic/claude-haiku-5.5";

export type Msg = { role: "user" | "assistant"; content: string };
export type PassThroughTool = { name: string; description?: string; parameters?: any };
export type TurnInput = {
  callId: string; source: "phone" | "web" | "test" | "replay"; callerId: string | null; messages: Msg[];
  passThrough: PassThroughTool[]; signal?: AbortSignal; now?: Date;
  /** Work that must finish but shouldn't hold up the reply. */
  pending?: Promise<unknown>[];
};
export type TurnEvents = { text: (t: string) => void; toolCall: (name: string, args: unknown) => void; done?: () => void };

export const VERSION = `${(process.env.VERCEL_GIT_COMMIT_SHA ?? "local").slice(0, 7)}-${createHash("sha1")
  .update(buildInstructions.toString() + buildInstructions({ now: new Date(0), callerPhone: null, callerIdMatch: [], facts: {}, urgency: null, urgencyReason: null, visitId: null, danger: null, account: null, callback: null, askHome: false, offered: [], prepared: null }))
  .digest("hex").slice(0, 5)}`;

const notesSchema = z.object({
  issue_type: z.enum(ISSUE_TYPES).nullable(),
  issue: z.string().nullable().describe("The problem in the caller's words, under 15 words"),
  started: z.string().nullable(),
  property_type: z.enum(["residential", "commercial"]).nullable(),
  someone_at_risk: z.boolean().nullable().describe("true if anyone at the home is elderly, an infant or very young, pregnant, or has a medical condition. false only if the caller said nobody is. null if not discussed."),
  who_is_at_risk: z.string().nullable(),
  name: z.string().nullable().describe("The caller's own name, not the name on the account if that's someone else"), account_name: z.string().nullable().describe("Full name on the account, only if it's someone else"), callback_phone: z.string().nullable(),
  street: z.string().nullable(), unit: z.string().nullable(), zip: z.string().nullable(),
  says_member: z.boolean().nullable(), renter: z.boolean().nullable(),
  system: z.string().nullable(), access: z.string().nullable(),
});
const NOTES_PROMPT = `You take notes for an HVAC dispatcher from a live phone call. Fill in only what the caller said or clearly confirmed. Use null for anything not said. Never guess. Casey is the agent's name, never the caller's. issue_type: no_heat and no_ac mean it isn't working at all; weak_heat and weak_ac mean it runs but poorly. Judge by the effect: a dead thermostat or a leak that leaves them without heat is no_heat; maintenance is a routine tune-up with nothing broken. If the caller corrects themselves (said AC, meant heat), use the correction. An apartment or house is residential. A store, office, restaurant, or a landlord's whole building is commercial. Judge risk by meaning, not just exact words: "my mom's eighty two", "my wife has COPD", "we have a newborn" are all true.`;

const MAX_CALLER_TURNS = 60;

export async function runTurn(input: TurnInput, ev: TurnEvents) {
  const t0 = performance.now();
  const since = () => Math.round(performance.now() - t0);
  const { callId, messages, signal } = input;
  const now = input.now ?? new Date();
  // When the line goes quiet, Cartesia sends a note as if the caller had said it. It isn't the caller.
  const quiet = messages.at(-1)?.role === "user" && isQuietNote(messages.at(-1)!.content);
  const spoken = messages.filter((m) => m.role === "user" && !isQuietNote(m.content));
  const turn = spoken.length;
  const said = quiet ? "" : spoken.at(-1)?.content ?? "";
  const lastAgent = messages.filter((m) => m.role === "assistant").at(-1)?.content ?? "";
  const logs: Promise<unknown>[] = [];
  const log = (kind: string, data: unknown, ms?: number) => void logs.push(store.step(callId, turn, kind, data, ms));

  // ── 1. Safety first. No database and no AI needed to say this. ──
  // Check everything said since the agent last spoke, in case the caller's words arrived in two pieces.
  const dangerLine = messages.slice(messages.map((m) => m.role).lastIndexOf("assistant") + 1).filter((m) => m.role === "user" && !isQuietNote(m.content)).map((m) => m.content).find((t) => detectDanger(t, lastAgent));
  const danger = dangerLine ? detectDanger(dangerLine, lastAgent) : null;
  const spanish = inSpanish(spoken.map((m) => m.content));
  const SAFETY_WORDS = spanish ? DANGER_SCRIPT_ES : DANGER_SCRIPT;
  const alreadyWarned = messages.some((m) => m.role === "assistant" && ALL_SAFETY_SCRIPTS.some((s) => m.content.includes(s.slice(0, 60))));
  if (danger && !alreadyWarned) {
    ev.text(SAFETY_WORDS[danger]);
    const spokenMs = since();
    ev.done?.();
    try {
      await store.openCall(callId, { source: input.source, callerId: input.callerId, version: VERSION });
      log("heard", { text: said || dangerLine });
      await markDanger(callId, danger, dangerLine ?? said, input);
      log("rule", { rule: `Safety: ${danger}`, because: dangerLine ?? said });
      log("said", { text: SAFETY_WORDS[danger], scripted: true }, spokenMs);
    } catch (e) { console.error("danger record failed", e); }
    await Promise.all([...logs, ...(input.pending ?? [])]);
    return;
  }

  // A runaway call (a TV, a robocaller) gets a polite goodbye. Danger was already checked above.
  if (turn > MAX_CALLER_TURNS) {
    // "Someone will follow up" has to be true, so ask the office first and only say it if that saved.
    const asked = await (async () => {
      const [row] = await sql`select facts, state from dashboard.calls where id = ${callId}`;
      const number = phoneDigits(row?.facts?.callback_phone) ?? phoneDigits(row?.state?.lookup?.phone) ?? phoneDigits(input.callerId);
      if (!number) return false;
      await fsm.createCallback({ callId, reason: "call_limit", name: row?.facts?.name ?? null, phone: number, summary: `The call ran past ${MAX_CALLER_TURNS} turns and was ended. ${row?.facts?.issue ?? ""}`.trim() });
      await sql`update dashboard.calls set outcome = coalesce(outcome, 'callback') where id = ${callId}`;
      return true;
    })().catch((e) => { console.error("turn limit callback failed", e?.message); return false; });
    ev.text(asked ? "I've reached the limit of what I can do on this call. Someone from our office will follow up. Goodbye." : "I've reached the limit of what I can do on this call. Please call us back if you still need help. Goodbye.");
    if (input.passThrough.some((p) => p.name === "end_call")) ev.toolCall("end_call", {});
    ev.done?.(); return;
  }

  const callerPhone = phoneDigits(input.callerId);
  const [call, callerIdMatch] = await Promise.all([
    store.openCall(callId, { source: input.source, callerId: input.callerId, version: VERSION }),
    fsm.findByPhone(callerPhone).catch(() => []),
  ]);
  // Find their account ourselves once we have a name and an address that agree. The model doesn't have to remember to.
  if (!call.state.lookup?.customerId && !call.state.danger && call.facts.name && call.facts.street) {
    const found = await matchAccount(String(call.facts.account_name ?? call.facts.name), String(call.facts.street), call.facts.unit ?? null, call.facts.zip ?? null).catch(() => null);
    if (found) {
      call.state.lookup = await asLookup(found, callId);
      await store.patchState(callId, { lookup: call.state.lookup });
      log("rule", { rule: "Account found", because: "First name, last name, street, and ZIP or unit all match a customer on file" });
    }
  }
  // Is this an address we've been to, and is it a real one? Checked once per address, as soon as the notes have it.
  if (call.facts.street && !call.state.danger && !call.state.lookup?.customerId) await lookUpAddress(call, String(call.facts.street), call.facts.unit ?? null, call.facts.zip ? String(call.facts.zip) : null, log);
  await acceptSpelledAddress(call, messages, log).catch(() => {});
  // Name and ZIP are asked first. If a customer with that name is on file in that ZIP, Casey can say so before the address.
  const earlyZip = (heardZip(said) ?? (call.facts.zip ? String(call.facts.zip) : "")).replace(/\D/g, ""), who = String(call.facts.account_name ?? call.facts.name ?? "").toLowerCase().replace(/[^a-z\s'-]/g, " ").trim().split(/\s+/).filter(Boolean);
  if (who.length >= 2 && earlyZip.length === 5 && !call.state.danger && !call.state.lookup?.customerId) {
    const key = `${who[0]}|${who.at(-1)}|${earlyZip}`;
    if (call.state.maybe?.key !== key) {
      const known = await fsm.findByName(who[0], who.at(-1)!, earlyZip).then((m) => m.length > 0).catch(() => null);
      if (known !== null) { call.state.maybe = { key, known }; await store.patchState(callId, { maybe: call.state.maybe }); if (known) log("rule", { rule: "May be a customer", because: "A customer with this name is on file in that ZIP" }); }
    }
  }
  const dbMs = since();
  if (said) log("heard", { text: said });
  // The agent's own greeting, heard back through a speakerphone. Don't answer it as if the caller said it.
  if (turn <= 2 && said && !danger && !call.state.danger && isEcho(said, [GREETING, ...OLD_GREETINGS])) {
    ev.text("Sorry, go ahead."); ev.done?.();
    log("rule", { rule: "Ignored an echo", because: "The caller's line was the agent's own greeting" });
    log("said", { text: "Sorry, go ahead.", scripted: true }, since());
    await Promise.all([...logs, ...(input.pending ?? [])]);
    return;
  }
  // The safety words were said, but the record didn't save (or the AI said them). Save it now.
  if ((danger || alreadyWarned) && !call.state.danger) {
    const kind = danger ?? messages.map((m) => (m.role === "assistant" ? scriptKind(m.content) : null)).find(Boolean) ?? "gas";
    await markDanger(callId, kind, dangerLine || said || "said earlier in the call", input).catch((e) => log("error", { where: "danger", message: String(e?.message ?? e).slice(0, 200) }));
    call.state.danger = kind;
  }
  // They talked over the safety words, so they may not have heard them. Say them again, up to three times.
  const started = call.state.danger ? messages.filter((m) => m.role === "assistant" && /^(Okay, stop for a second|Espere un momento)/.test(m.content.trim())).length : 0;
  if (call.state.danger && !alreadyWarned && started < 3) {
    ev.text(SAFETY_WORDS[call.state.danger]); ev.done?.();
    log("said", { text: SAFETY_WORDS[call.state.danger], scripted: true }, since());
    await Promise.all([...logs, ...(input.pending ?? [])]);
    return;
  }
  if (quiet) log("quiet", { note: "The caller went quiet" });
  // On a safety call the office always calls back. Code asks for it once, so Casey can say so truthfully without a tool.
  if (call.state.danger && !call.state.callback) {
    const ok = await fsm.createCallback({ callId, reason: "safety", name: call.facts.name ?? null, phone: phoneDigits(call.facts.callback_phone) ?? phoneDigits(call.state.lookup?.phone) ?? callerPhone, summary: `Safety call: ${call.state.danger.replace("_", " ")}. Told to leave and call 911. Call back about a visit once the home is safe. ${call.facts.issue ?? ""}`.trim() }).then(() => true).catch(() => false);
    if (ok) { call.state.callback = "safety"; await store.patchState(callId, { callback: "safety" }); log("rule", { rule: "Callback created by code", because: "Safety call" }); }
  }
  // Silence right after the read-back: check in and read it back again in code, so their yes can book it without a third hearing.
  const waiting = call.state.prepared;
  if (quiet && waiting && !call.state.visitId && !call.state.danger && heardReadBack(lastAgent, waiting.visit as any) && !/^are you still there/i.test(lastAgent.trim())) {
    const line = `Are you still there? ${waiting.readBack}`;
    ev.text(line); ev.done?.();
    log("said", { text: line, scripted: true }, since());
    await Promise.all([...logs, ...(input.pending ?? [])]);
    return;
  }

  // ── 3. Notes run beside the reply. ──
  const notes = said ? takeNotes(input, call, turn, now, log).catch((e) => log("error", { where: "notes", message: String(e?.message ?? e).slice(0, 200) })) : null;

  // An address the city doesn't list is questioned by code, on the first turn we know. The AI was told to and put it off for eight turns.
  if (!quiet && !spanish && !call.state.danger && !call.state.visitId && pendingAddressCheck(call.state.address, messages, "")) {
    const line = "Thanks. Before we go on, I'm not finding that address. Can you spell the street name for me?";
    ev.text(line); ev.done?.();
    log("rule", { rule: "Asked to spell the street", because: `${call.state.address!.street} isn't in the city's address list` });
    log("said", { text: line, scripted: true }, since());
    await notes;
    await Promise.all([...logs, ...(input.pending ?? [])]);
    return;
  }

  // ── 2. Reply. ──
  // Checked in code the moment they say it, so nobody answers ten more questions before hearing we can't come.
  const zip = heardZip(said) ?? (call.facts.zip ? String(call.facts.zip) : null);
  const outsideZip = zip && serviceArea(zip).status === "out" ? zip : null;
  if (outsideZip && heardZip(said)) log("rule", { rule: "Outside the area", because: `ZIP ${outsideZip}` });
  const instructions = buildInstructions({
    now, callerPhone, callerIdMatch, facts: call.facts, urgency: call.urgency, urgencyReason: call.urgency_reason,
    visitId: call.state.visitId ?? null, danger: call.state.danger ?? null,
    account: call.state.lookup?.customerId && call.state.lookup.phone ? { member: call.state.lookup.member, ending: sayDigits(call.state.lookup.phone.slice(-4)), accessOnFile: !!call.state.lookup.access, history: call.state.lookup.history } : null,
    offered: call.state.offered ?? [],
    callback: call.state.callback ?? null, outsideZip, spanish, address: call.state.address ? (call.state.address.onFile ? "on_file" : call.state.address.real === "yes" ? "not_on_file" : null) : null,
    askZip: !spanish && !!call.facts.street && !zip && !call.state.prepared,
    maybeKnown: !!call.state.maybe?.known, prioritySaid: messages.some((m) => m.role === "assistant" && /\bpriority\b/i.test(m.content)),
    heardName: turn === 1 && !call.facts.name ? firstNameHeard(said) : null,
    confirmedAddress: call.state.address?.verified && call.facts.street && fsm.streetKey(call.state.address.verified) !== fsm.streetKey(String(call.facts.street)) ? call.state.address.verified : null,
    repeating: quiet ? null : repeatedQuestion(messages.filter((m) => m.role === "assistant").map((m) => m.content)),
    addressUnconfirmed: addressUnconfirmed(call.state.address, messages) ? call.state.address!.street : null,
    addressSaid: messages.some((m) => m.role === "assistant" && /\bon file\b|been out to your home/i.test(m.content)),
    addressCheck: pendingAddressCheck(call.state.address, messages, call.facts.zip ? String(call.facts.zip) : ""), askHome: !spanish && turn >= 2 && !call.facts.property_type && !call.state.prepared,
    prepared: call.state.prepared ? { readBack: call.state.prepared.readBack, label: call.state.prepared.visit.label, street: call.state.prepared.visit.street } : null,
  });
  // If they talked over "you're booked", Cartesia drops that reply and they never hear it. Say it before anything else.
  const bookedLabel = call.state.visitId ? (call.state.prepared?.visit.label as string | undefined) : undefined;
  const missedConfirmation = !!bookedLabel && !quiet && !call.state.danger && !messages.some((m) => m.role === "assistant" && claimsBooked(m.content));
  let full = "", firstMs = 0, escalated = false, finished = false, failed = false, onlyFiller = false;
  const out = digitSpeaker((t) => { if (!firstMs) firstMs = since(); full += t; ev.text(t); });
  const say = (t: string) => { if (t && !escalated && !finished) out.push(t); };

  if (missedConfirmation) { say(`Just so you know, your visit is booked for ${bookedLabel}. `); log("rule", { rule: "Repeated the booking", because: "The caller talked over it and never heard it" }); }

  let slow: ReturnType<typeof setTimeout> | undefined;
  try {
    const tools: Record<string, any> = makeTools({ input, call, turn, said, lastAgent, callerPhone, callerIdMatch, now, log, onDanger: (d) => {
      if (!alreadyWarned) { out.flush(); say((full && !/\s$/.test(full) ? " " : "") + SAFETY_WORDS[d]); out.flush(); }
      escalated = true;
    }, onReadBack: (line) => { out.flush(); say((full && !/\s$/.test(full) ? " " : "") + line); out.flush(); finished = true; }, onBooked: (line) => { out.flush(); say((full && !/\s$/.test(full) ? " " : "") + line); out.flush(); finished = true; } });
    // Silence is never a yes: nothing can be looked up or booked on a quiet turn.
    if (quiet) for (const k of Object.keys(tools)) delete tools[k];
    if (spanish) for (const k of ["find_times", "prepare_visit", "confirm_visit", "lookup_member"]) delete tools[k];
    // One visit per call. Anything after that goes to a person, so nothing can sound changed when it isn't.
    if (call.state.visitId) for (const k of ["find_times", "prepare_visit", "confirm_visit"]) delete tools[k];
    // No confirmed address, no booking. It goes to a person.
    if (addressUnconfirmed(call.state.address, messages)) for (const k of ["find_times", "prepare_visit", "confirm_visit"]) delete tools[k];
    if (call.state.danger) for (const k of ["find_times", "prepare_visit", "confirm_visit", "lookup_member", "report_danger"]) delete tools[k];
    // On a safety call, code has already asked the office to call back (below), so Casey never "sets that up".
    if (call.state.danger) delete tools.create_callback;
    for (const p of input.passThrough) tools[p.name] = tool({ description: p.description ?? p.name, inputSchema: jsonSchema(p.parameters ?? { type: "object", properties: {} }) });

    const result = streamText({
      model: gateway(REPLY_MODEL), instructions, tools, temperature: 0.4, maxOutputTokens: 260, maxRetries: 1,
      messages: messages.length ? messages.map((m) => (m.role === "user" && isQuietNote(m.content) ? { ...m, content: "(Silence on the line. In a few words, check they're still there. If they were answering a question, gently repeat it.)" } : m)) : [{ role: "user", content: "(The call just connected.)" }],
      stopWhen: [isStepCount(5), () => finished || escalated], abortSignal: signal,
      // A hung model is cut off instead of leaving the caller in silence, and the gateway tries another provider if this one is down.
      timeout: { firstChunkMs: 8000, chunkMs: 6000 },
      providerOptions: { gateway: { models: [FALLBACK_MODEL] } satisfies GatewayProviderOptions },
    });
    // If the model stalls, fill the silence instead of leaving the caller wondering.
    slow = setTimeout(() => { if (!full.trim() && !quiet && said) { say(spanish ? "Un momento. " : "Just a second. "); onlyFiller = true; log("slow", { note: "The model was slow, so code said 'Just a second.'" }); } }, 1900);
    input.pending ??= [];
    const clearSlow = () => clearTimeout(slow);
    let pendingEnd = null as { name: string; args: unknown } | null;
    for await (const part of result.stream) {
      if (part.type === "text-delta") { clearSlow(); onlyFiller = false; say(part.text); }
      // Never leave the caller in silence while a tool runs.
      else if (part.type === "tool-input-start" && (!full.trim() || missedConfirmation) && FILLER[part.toolName] && !spanish) { say(`${pick(FILLER[part.toolName], turn)} `); }
      else if (part.type === "finish-step") say(" ");
      else if (part.type === "tool-call" && input.passThrough.some((p) => p.name === part.toolName)) pendingEnd = { name: part.toolName, args: part.input };
      else if (part.type === "error") throw part.error;
    }
    clearSlow();
    if (!escalated) out.flush();
    // What the AI says has to be true. If it claims a booking that isn't saved, code corrects it before anything else happens.
    const st = call.state;
    if (!escalated && !finished && !st.visitId && !st.danger && claimsBooked(full)) {
      log("error", { where: "guard", message: "The AI said it was booked, but nothing is saved. Code corrected it." });
      pendingEnd = null;
      if (st.prepared) { st.prepared = { ...st.prepared, turn }; await store.patchState(callId, { prepared: st.prepared }); say(` Sorry, hold on, that isn't saved yet. ${st.prepared.readBack}`); }
      else say(" Sorry, hold on. That isn't booked yet. Let me finish getting your details.");
      out.flush();
    }
    // After a booking, a request to change it has to reach a person, whatever the AI says about it.
    if (!escalated && st.visitId && !st.callback && wantsChange(said)) {
      const number = phoneDigits(st.prepared?.visit.phone) ?? callerPhone;
      if (number) {
        await fsm.createCallback({ callId, reason: "change_booking", name: st.prepared?.visit.name ?? null, phone: number, summary: `Wants to change visit ${st.visitId}. They said: ${said.slice(0, 160)}` });
        st.callback = "change_booking"; await store.patchState(callId, { callback: "change_booking" });
        log("rule", { rule: "Callback created by code", because: "The caller asked to change a booked visit" });
      }
      if (claimsChanged(full)) { log("error", { where: "guard", message: "The AI said it changed the visit. It can't. Code corrected it." }); say(" Sorry, to be clear, I can't change it myself. Your original time still stands, and the office will call you about the change."); out.flush(); }
    }
    // After a booking, "the office will follow up" has to be real too.
    if (!escalated && st.visitId && !st.callback && (promisesCallback(full) || promisesNote(full))) {
      const number = phoneDigits(st.prepared?.visit.phone) ?? callerPhone;
      if (number) {
        await fsm.createCallback({ callId, reason: "other", name: st.prepared?.visit.name ?? null, phone: number, summary: `Follow-up about visit ${st.visitId}. They said: ${said.slice(0, 160)}` });
        st.callback = "other"; await store.patchState(callId, { callback: "other" });
        log("rule", { rule: "Callback created by code", because: "The agent promised a follow-up" });
      }
    }
    // If it promised a call back, make sure there is one.
    if (!escalated && !st.visitId && !st.callback && !st.danger && promisesCallback(full)) {
      const [row] = await sql`select facts from dashboard.calls where id = ${callId}`;
      const f = row?.facts ?? call.facts, number = phoneDigits(f.callback_phone) ?? phoneDigits(st.lookup?.phone) ?? callerPhone;
      if (number && f.property_type !== "commercial") {
        const reason = f.zip && serviceArea(String(f.zip)).status === "check" ? "check_area" : "other";
        await fsm.createCallback({ callId, reason, name: f.name ?? null, phone: number, summary: `The agent promised a call back. ${f.issue ?? ""}`.trim() });
        await store.patchState(callId, { callback: reason }); await store.setOutcome(callId, "callback");
        log("rule", { rule: "Callback created by code", because: "The agent promised one" });
      }
    }
    if (finished) pendingEnd = null;
    if (pendingEnd && pendingEnd.name !== "end_call" && !escalated) { ev.toolCall(pendingEnd.name, pendingEnd.args); log("phone", { action: pendingEnd.name }); }
    else if (pendingEnd && !escalated) {
      // Never hang up without a goodbye.
      if (st.danger) { if (!full.trim()) { say(spanish ? "Por favor, cuelgue y llame al nueve once ahora mismo." : "Please hang up and call nine one one right now."); out.flush(); } }
      else if (!/\bthank(?:s| you) for calling\b|gracias por llamar/i.test(full)) { say(`${full.trim() && !/\s$/.test(full) ? " " : ""}${spanish ? "Gracias por llamar a Summit Air. Que le vaya bien." : goodbye(now)}`); out.flush(); } ev.toolCall(pendingEnd.name, pendingEnd.args); log("phone", { action: pendingEnd.name }); }
    if ((!full.trim() || onlyFiller) && !pendingEnd && !signal?.aborted) { failed = true; log("error", { where: "reply", message: "Model returned nothing" }); }
  } catch (e: any) {
    if (signal?.aborted) log("interrupted", { heardSoFar: full });
    else { failed = true; log("error", { where: "reply", message: String(e?.message ?? e).slice(0, 300) }); }
  } finally { clearTimeout(slow); }
  const st = call.state;
  if (failed && !escalated && !finished) {
    const n = (st.failures ?? 0) + 1, gap = full.trim() && !/\s$/.test(full) ? " " : "";
    await store.patchState(callId, { failures: n }).catch(() => {});
    if (n < 2) { if (!full.trim() || onlyFiller) say(gap + (spanish ? "Perdón, tengo un problema. ¿Puede repetirlo? " : "Sorry, I'm having trouble on my end. Could you say that one more time? ")); }
    else if (st.danger) say(gap + (spanish ? "Por favor, cuelgue y llame al nueve once ahora mismo." : "Please hang up and call nine one one right now."));
    else {
      // Twice in a row: stop asking them to repeat. Get a person to call, and only say so if that saved.
      const number = phoneDigits(call.facts.callback_phone) ?? phoneDigits(st.lookup?.phone) ?? callerPhone;
      let asked = !!st.callback;
      if (!asked && number) asked = await fsm.createCallback({ callId, reason: "system_failure", name: call.facts.name ?? null, phone: number, summary: `The AI stopped answering during the call. ${call.facts.issue ?? ""}`.trim() })
        .then(async () => { st.callback = "system_failure"; await store.patchState(callId, { callback: "system_failure" }); if (!st.visitId) await store.setOutcome(callId, "callback"); return true; }).catch(() => false);
      say(gap + (spanish
        ? (asked ? "Lo siento, nuestro sistema tiene problemas. Nuestra oficina le va a llamar. Si alguien está en peligro, llame al nueve once." : "Lo siento, nuestro sistema tiene problemas. Por favor, llame de nuevo en unos minutos. Si alguien está en peligro, llame al nueve once.")
        : (asked ? "I'm sorry, our system is having trouble right now. I've asked our office to call you back. If anyone is in danger, please call nine one one." : "I'm sorry, our system is having trouble right now. Please call us back in a few minutes. If anyone is in danger, please call nine one one.")));
      log("rule", { rule: "Stopped asking the caller to repeat", because: `${n} replies in a row failed` });
    }
    out.flush();
  } else if (!failed && st.failures && full.trim()) background(input, store.patchState(callId, { failures: 0 }));
  ev.done?.();
  log("said", { text: full.trim() }, firstMs || undefined);
  log("timing", { database: dbMs, firstWords: firstMs, total: since() });
  await notes;
  await Promise.all([...logs, ...(input.pending ?? [])]);
}

/** Looks the address up in our customers and in the city's address list, once per address. */
async function lookUpAddress(call: store.CallRow, street: string, unit: string | null, zip: string | null, log: (k: string, d: unknown) => void) {
  const z = (zip ?? "").replace(/\D/g, ""), key = `${fsm.streetKey(street)}|${fsm.unitKey(unit)}|${z}`;
  if (call.state.address?.key === key) return call.state.address;
  const [onFile, real] = await Promise.all([
    fsm.findByAddress(street, unit, zip).then((m) => m.length > 0).catch(() => null),
    z.length === 5 && serviceArea(z).status === "in" ? checkAddress(street, z) : null,
  ]);
  if (onFile === null) return call.state.address ?? null;
  // Once an address is found or confirmed, a later misspelling by the note-taker ("Barry", "Bery") doesn't undo it.
  const known = call.state.address?.verified, same = !!known && !onFile && real?.found !== "yes" && sameAddressRoughly(street, known);
  const address: NonNullable<store.CallState["address"]> = same ? { key, street: known!, onFile, real: "yes", verified: known! }
    : { key, street, onFile, real: onFile ? "yes" : real?.found ?? null, ...(!onFile && real?.found === "near" ? { suggest: real.suggest } : {}), ...(!onFile && real?.found === "yes" ? { verified: street } : {}) };
  if (same) { call.state.address = address; await store.patchState(call.id, { address }); return address; }
  call.state.address = address;
  await store.patchState(call.id, { address });
  log("rule", { rule: onFile ? "Address is on file" : "Address isn't on file", because: street });
  if (!onFile && real) log("rule", { rule: real.found === "yes" ? "Address is real" : real.found === "near" ? "Address is close to a real one" : "Address not found in New York City", because: real.found === "near" ? `${street} → ${real.suggest}` : street });
  return address;
}
const ASKED_TO_SPELL = /spell the street|spell it out|spell that|not finding that address/i;
/** The caller spelled the street. If the spelling is a real street at that number and ZIP, that's the address. Decided in code. */
async function acceptSpelledAddress(call: store.CallRow, messages: Msg[], log: (k: string, d: unknown) => void) {
  const a = call.state.address;
  if (!a || a.onFile || (a.real !== "near" && a.real !== "no")) return;
  const at = messages.findIndex((m) => m.role === "assistant" && ASKED_TO_SPELL.test(m.content));
  if (at < 0) return;
  // A spelled last name can arrive too, so try each thing they spelled until one is a real street.
  const spelled = messages.slice(at + 1).filter((m) => m.role === "user" && !isQuietNote(m.content)).map((m) => spelledOut(m.content)).filter((x): x is string => !!x).slice(-3);
  let real: string | null = null;
  for (const letters of spelled) {
    real = a.suggest && spellsStreet(letters, a.suggest) ? a.suggest : null;
    if (!real) {
      const tried = respell(a.street, letters), found = await checkAddress(tried, a.key.split("|")[2] ?? "");
      real = found?.found === "yes" ? tried : found?.found === "near" && spellsStreet(letters, found.suggest) ? found.suggest : null;
    }
    if (real) break;
  }
  if (!real) return;
  call.state.address = { ...a, street: real, real: "yes", verified: real };
  await store.patchState(call.id, { address: call.state.address });
  log("rule", { rule: "Caller spelled the street", because: `${a.street} → ${real}` });
}
/** Has the agent already asked about an address the city doesn't list? */
const askedAboutAddress = (_a: NonNullable<store.CallState["address"]>, agentWords: string) => ASKED_TO_SPELL.test(agentWords);
/**
 * We asked about the address, the caller answered, the notes caught up, and it still isn't a real one.
 * The turn right after the question doesn't count: the notes haven't heard the answer yet.
 */
function addressUnconfirmed(a: store.CallState["address"], messages: Msg[]) {
  if (!a || a.onFile || (a.real !== "near" && a.real !== "no")) return false;
  const at = messages.findIndex((m) => m.role === "assistant" && askedAboutAddress(a, m.content));
  return at >= 0 && messages.slice(at + 1).filter((m) => m.role === "user" && !isQuietNote(m.content)).length >= 2;
}
function pendingAddressCheck(a: store.CallState["address"], messages: Msg[], zip: string) {
  if (!a || a.onFile || (a.real !== "near" && a.real !== "no")) return null;
  if (askedAboutAddress(a, messages.filter((m) => m.role === "assistant").map((m) => m.content).join("\n"))) return null;
  return { street: a.street, zip, real: a.real, suggest: a.suggest };
}

/** Did the caller actually say this ZIP at some point? */
function zipWasSaid(zip: string, messages: Msg[], noted: unknown) {
  const z = String(zip ?? "").replace(/\D/g, "");
  if (z.length !== 5) return true; // a malformed ZIP gets its own, clearer error
  return String(noted ?? "").replace(/\D/g, "") === z || messages.some((m) => m.role === "user" && unsayDigits(m.content).replace(/(\d)[\s,-]+(?=\d)/g, "$1").includes(z));
}

type Account = fsm.CustomerMatch;
const asLookup = async (m: Account, callId: string) => ({ history: await fsm.history(m.customerId, callId).catch(() => undefined), customerId: m.customerId, member: m.member, phone: m.phone, access: m.accessNotes, first: m.firstName, last: m.lastName, street: m.street });

const describeHistory = (h?: fsm.History) => ({
  last_visit: h?.last ? `${h.last.when}: ${h.last.work}, ${h.last.system}` : undefined,
  upcoming_visit: h?.upcoming ? `${h.upcoming.label}: ${h.upcoming.issue}` : undefined,
});

/** Enough to trust that a caller is this customer: full name, street, and the ZIP or unit. */
async function matchAccount(name: string, street: string, unit: string | null, zip: string | null): Promise<Account | null> {
  const parts = name.trim().toLowerCase().split(/\s+/);
  if (parts.length < 2 || (!zip && !unit)) return null;
  const found = (await fsm.findByAddress(street, unit, zip)).filter((m) => m.firstName.toLowerCase() === parts[0] && m.lastName.toLowerCase() === parts.at(-1)
    && ((zip && m.zip === zip.replace(/\D/g, "")) || (unit && m.unit && fsm.unitKey(m.unit) === fsm.unitKey(unit))));
  return found.length === 1 ? found[0] : null;
}

/** Did the agent's last line really contain this exact visit? */
function heardReadBack(lastAgent: string, v: { label: string; street: string; unit?: string | null; phone: string }) {
  const flat = (t: string) => t.toLowerCase().replace(/\b12\s*am\b/g, "midnight").replace(/\b12\s*pm\b/g, "noon").replace(/[^a-z0-9]/g, "");
  const heard = flat(unsayDigits(lastAgent));
  const pieces = [v.street, v.label.slice(v.label.indexOf("between")), v.label.split(",")[1] ?? v.label, v.phone.slice(-4), ...(v.unit ? [v.unit] : [])];
  return pieces.every((x) => heard.includes(flat(unsayDigits(x))));
}

const background = (input: TurnInput, p: Promise<unknown>) => void (input.pending ??= []).push(p.catch((e) => console.error("background", e?.message)));

const goodbye = (now: Date) => { const h = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" }).format(now)); return `Thank you for calling Summit Air. Have a good ${h >= 17 || h < 5 ? "night" : "day"}.`; };

const FILLER: Record<string, string[]> = {
  find_times: ["Let me check our times.", "Let me see what's open.", "One moment."],
  prepare_visit: ["Okay.", "All right."],
  confirm_visit: ["Okay.", "Great, one moment."],
  create_callback: ["Okay, let me set that up."],
  lookup_member: ["Let me look that up.", "One second.", "Let me check on that."],
};
const pick = (list: string[], n: number) => list[n % list.length];

async function markDanger(callId: string, danger: Danger, said: string, input: TurnInput) {
  const { urgency, reason } = rateUrgency({ danger, now: new Date() });
  await Promise.all([store.patchState(callId, { danger }), store.raiseUrgency(callId, urgency, `${reason}: "${said.slice(0, 160)}"`), store.setOutcome(callId, "safety")]);
  const from = phoneDigits(input.callerId);
  const alert = await store.openAlert(callId, "danger", `${danger === "gas" ? "Gas smell" : danger === "fire" ? "Smoke or fire" : "Carbon monoxide"} reported. The caller was told to leave and call 911.${from ? ` Their number is ${from.split("").join(" ")}.` : ""}`);
  // Danger rings right away. Nothing else is worth waiting for.
  if (alert.isNew) background(input, fireAlert(alert.id, input.source));
}

/**
 * Flags the call on the dashboard at once. The phone rings when there's an
 * address to act on, or when the call ends without one (see alerts.ts).
 */
async function markPriority(callId: string, reason: string, summary: string, opts: { hasAddress: boolean; better: boolean }, input: TurnInput, log: (k: string, d: unknown) => void) {
  if (await store.raiseUrgency(callId, "priority", reason)) log("rule", { rule: "Priority", because: reason });
  const alert = await store.openAlert(callId, "priority", summary, opts.better);
  if (alert.isNew) log("alert", { id: alert.id, summary });
  const [row] = await sql`select ended_at from dashboard.calls where id = ${callId}`;
  // If they already hung up, the end-of-call check has been and gone. Ring now.
  if (alert.waiting && (opts.hasAddress || row?.ended_at)) background(input, fireAlert(alert.id, input.source));
}

async function takeNotes(input: TurnInput, call: store.CallRow, turn: number, now: Date, log: (k: string, d: unknown, ms?: number) => void) {
  const t0 = performance.now();
  const convo = `Today is ${now.toDateString()}.\n` + input.messages.filter((m) => !isQuietNote(m.content)).map((m) => `${m.role === "user" ? "Caller" : "Agent"}: ${m.content}`).join("\n");
  const { output } = await generateText({
    model: gateway(NOTES_MODEL), instructions: NOTES_PROMPT, prompt: convo,
    output: Output.object({ schema: notesSchema }), maxOutputTokens: 500, maxRetries: 1,
  });
  // Short, single-line notes only. They end up in prompts and in the on-call message.
  const facts = Object.fromEntries(Object.entries(output).filter(([, v]) => v !== null && v !== "").map(([k, v]) => [k, typeof v === "string" ? v.replace(/[\r\n]+/g, " ").slice(0, 120) : v]));
  await sql`update dashboard.calls set facts = facts || ${JSON.stringify(facts)}::jsonb, facts_turn = ${turn} where id = ${input.callId} and facts_turn <= ${turn}`;
  log("notes", facts, Math.round(performance.now() - t0));
  const [latest] = await sql`select state from dashboard.calls where id = ${input.callId}`;
  if (call.state.danger || latest?.state?.danger) return;
  // Found out we don't serve them: stand down, and don't ring anyone.
  if (output.property_type === "commercial") return store.standDown(input.callId, "declined_commercial", "A business. Summit Air only serves homes.");
  if (output.zip && serviceArea(output.zip).status === "out") return store.standDown(input.callId, "out_of_area", `ZIP ${output.zip} is outside the service area`);
  if (!output.issue_type) return;
  // Don't rate it while it's unclear whether they mean the heat or the AC.
  if (seasonMismatch(output.issue_type, now) && turn < 2) return;
  const { urgency, reason } = rateUrgency({ issue: output.issue_type, vulnerable: output.someone_at_risk, now });
  if (urgency === "priority") {
    const who = output.who_is_at_risk ? ` (${output.who_is_at_risk})` : "";
    const where = output.street ? `${output.street}${output.unit ? `, unit ${output.unit}` : ""}${output.zip ? `, ZIP ${output.zip.split("").join(" ")}` : ""}` : "Address not given yet";
    await markPriority(input.callId, reason + who, `${reason}${who}. ${where}.${output.name ? ` Caller is ${output.name}.` : ""}`, { hasAddress: /\d/.test(output.street ?? "") && !!output.zip && output.property_type === "residential", better: true }, input, log);
    // The reason can get more serious after the first flag, so keep it current.
    await sql`update dashboard.calls set urgency_reason = ${reason + who} where id = ${input.callId} and urgency = 'priority'`;
  } else await store.raiseUrgency(input.callId, urgency, reason);
}

export function makeTools(c: {
  input: TurnInput; call: store.CallRow; turn: number; said: string; lastAgent: string; callerPhone: string | null; callerIdMatch: fsm.CustomerMatch[]; now: Date;
  log: (k: string, d: unknown, ms?: number) => void; onDanger: (d: Danger) => void; onReadBack: (line: string) => void; onBooked: (line: string) => void;
}) {
  const { input, call, turn, said, log, now } = c;
  const state = call.state;
  const save = async (patch: store.CallState) => { Object.assign(state, patch); await store.patchState(input.callId, patch); };

  /** Runs a tool, times it, records it, and turns a crash into an honest answer. */
  const run = <A,>(name: string, fn: (a: A) => Promise<Record<string, unknown>>) => async (args: A) => {
    const t = performance.now();
    try {
      const result = await fn(args);
      log("tool", { name, args, result }, Math.round(performance.now() - t));
      return result;
    } catch (e: any) {
      log("tool", { name, args, failed: String(e?.message ?? e).slice(0, 200) }, Math.round(performance.now() - t));
      return { error: "The system didn't respond. Do not say it's booked. Say the office will call back and use create_callback." };
    }
  };

  return {
    report_danger: tool({
      description: "Use immediately if the caller describes a gas smell, carbon monoxide, smoke or fire in any words. Use it before saying anything.",
      inputSchema: z.object({ kind: z.enum(["gas", "carbon_monoxide", "fire"]) }),
      execute: run("report_danger", async ({ kind }: { kind: Danger }) => { c.onDanger(kind); await markDanger(input.callId, kind, said, input); return { done: true, note: "The caller has been given the safety steps. Say nothing more this turn." }; }),
    }),

    lookup_member: tool({
      description: "Finds a past customer or member. Use once you have their name. Include the address and ZIP if you have them, because it can match on either.",
      inputSchema: z.object({ first_name: z.string(), last_name: z.string().nullable(), zip: z.string().nullable(), street: z.string().nullable(), unit: z.string().nullable() }),
      execute: run("lookup_member", async (a: { first_name: string; last_name: string | null; zip: string | null; street: string | null; unit: string | null }) => {
        if ((state.lookupMisses ?? 0) >= 3) return { found: false, note: "Too many tries. Say the office will confirm their account, and get a callback number." };
        const first = a.first_name.trim().toLowerCase(), last = a.last_name?.trim().toLowerCase();
        if (!last) return { found: false, note: "Not looked up yet. You need the first AND last name on the account. Ask for it. Don't say you couldn't find it." };
        // Calling from the number on file plus the right full name is enough. Otherwise they need the address too.
        const byPhone = c.callerIdMatch.filter((m) => m.firstName.toLowerCase() === first && m.lastName.toLowerCase() === last);
        const m = byPhone.length === 1 ? byPhone[0] : a.street ? await matchAccount(`${first} ${last}`, a.street, a.unit, a.zip) : null;
        if (m) {
          await save({ lookup: await asLookup(m, input.callId) });
          return { found: true, number_on_file_ending: sayDigits(m.phone.slice(-4)), history: undefined, ...describeHistory(state.lookup?.history), entry_and_pets_on_file: !!m.accessNotes, note: "Offer to use the number on file. Mention the last visit or upcoming visit once. If entry and pets are on file, only ask whether anything changed. Share nothing else." };
        }
        const enough = !!a.street && (!!a.zip || !!a.unit);
        if (enough) await save({ lookup: { customerId: null, member: "unverified", phone: null }, lookupMisses: (state.lookupMisses ?? 0) + 1 });
        return { found: false, note: enough ? "No match. Don't say what we do or don't have. Book anyway, say the office will confirm their account, and get a callback number." : "You can look them up, you just need a bit more: ask for their street address and ZIP, then look again." };
      }),
    }),

    find_times: tool({
      description: "Finds open visit times. Use once you know the problem, the ZIP, and (if there's no heat or AC) whether anyone is at risk.",
      inputSchema: z.object({
        zip: z.string(), issue_type: z.enum(ISSUE_TYPES),
        property_type: z.enum(["residential", "commercial", "not_asked"]),
        someone_at_risk: z.boolean().nullable().describe("null if you haven't asked"),
        not_before: z.string().nullable().describe("YYYY-MM-DD if they asked for a later day, otherwise null"),
        part_of_day: z.enum(["any", "morning", "afternoon", "evening"]).describe("Use when they ask for daytime or say a time doesn't work. 'any' finds the soonest."),
        hour: z.number().nullable().describe("If they name an hour, the visit start hour from 0 to 23, such as 6 for six in the morning. Otherwise null."),
        season_checked: z.boolean().describe("true only if the problem doesn't fit the season (AC in winter, heat in summer) and the caller has confirmed which one they mean. Otherwise false."),
      }),
      execute: run("find_times", async (a: { property_type: "residential" | "commercial" | "not_asked"; zip: string; issue_type: (typeof ISSUE_TYPES)[number]; someone_at_risk: boolean | null; not_before: string | null; part_of_day: fsm.PartOfDay; hour: number | null; season_checked: boolean }) => {
        if (a.property_type === "commercial") { await store.standDown(input.callId, "declined_commercial", "A business. Summit Air only serves homes."); return { error: "Summit Air only does residential work. Don't book. Explain kindly." }; }
        if (a.property_type === "not_asked") return { error: "First ask whether it's a residential address or a business." };
        if (seasonMismatch(a.issue_type, now) && !a.season_checked) return { error: "That doesn't fit the season. First ask whether it's the heat or the AC that's out." };
        if ((a.issue_type === "no_heat" || a.issue_type === "no_ac") && a.someone_at_risk === null) return { error: "First ask if anyone there is elderly, very young, or has a medical condition." };
        // The ZIP has to be one the caller said. The AI once made one up when they only said "Brooklyn".
        if (!zipWasSaid(a.zip, input.messages, call.facts.zip)) return { error: "The caller hasn't given that ZIP. Don't guess one from the neighborhood. Ask for their five-digit ZIP code." };
        const area = serviceArea(a.zip);
        if (area.status === "bad_zip") return { error: "That isn't a five-digit ZIP. Ask again." };
        if (area.status === "out") { await store.standDown(input.callId, "out_of_area", `ZIP ${a.zip} is outside the service area`); return { in_area: false, note: "Outside Summit Air's area. Apologize, don't book. If it's urgent, suggest calling another local company now." }; }
        if (area.status === "check") return { in_area: "unsure", note: "This ZIP is on a county line. Don't book. Use create_callback with reason 'check_area' and say the office will confirm quickly." };
        const rated = rateUrgency({ issue: a.issue_type, vulnerable: a.someone_at_risk, now });
        // A call that's already a priority stays one.
        const urgency = call.urgency === "priority" ? "priority" : rated.urgency, reason = rated.reason;
        if (rated.urgency === "priority") await markPriority(input.callId, reason, `${reason}. ZIP ${a.zip}.`, { hasAddress: false, better: false }, input, log);
        else await store.raiseUrgency(input.callId, urgency, reason);
        const after = a.not_before ? new Date(`${a.not_before}T05:00:00Z`) : undefined;
        if (after && (Number.isNaN(after.getTime()) || after.getTime() < now.getTime() - 86_400_000)) return { error: "That date is in the past or isn't a real date. Check the list of dates and try again." };
        const slots = await fsm.openSlots({ borough: area.borough!, priority: urgency === "priority", test: input.source === "test", after, part: a.part_of_day, hour: a.hour });
        await save({ offered: slots.map(({ id, label }) => ({ id, label, borough: area.borough!, priority: urgency === "priority", turn, named: a.hour != null })) });
        if (!slots.length) return { slots: [], note: "Nothing open for that. Try part_of_day 'any' or a later day first. If there's still nothing, use create_callback with reason 'no_times'." };
        return { priority: urgency === "priority", slots: slots.map(({ id, label }) => ({ slot_id: id, time: label })), note: "Offer one or two. If they name a time you didn't offer, like 'six', don't round it to one you did. Search again with hour. These are only the first matches. If none work, ask when is better and search again with part_of_day or not_before." };
      }),
    }),

    prepare_visit: tool({
      description: "Checks that you have everything and returns the read-back to say. This does NOT book.",
      inputSchema: z.object({
        slot_id: z.string(), name: z.string().describe("The caller's own name, the person the technician will meet. Not the account holder's, unless that's them."), account_name: z.string().nullable().describe("The full name on the account, only if it's different from the caller's"), callback_phone: z.string().describe("Ten digits, or 'caller_id' if they said the number they're calling from is best, or 'on_file' if they chose the number on file"), street: z.string().describe("Number and street"),
        unit: z.string().nullable(), zip: z.string(), property_type: z.enum(["residential", "commercial", "not_asked"]),
        started: z.string().describe("When the problem started, or 'n/a' for maintenance, or 'not asked'"),
        issue_type: z.enum(ISSUE_TYPES), issue: z.string().describe("What a technician should know, one line"),
        system_type: z.string().describe("Such as gas furnace, boiler, central AC, window unit, heat pump, or 'not sure'"),
        access_notes: z.string().describe("Buzzer, gate, pets, or 'none'. If we have it on file, only what changed, or 'no change'"),
        someone_at_risk: z.boolean().nullable(), who_is_at_risk: z.string().nullable(),
        says_member: z.boolean().nullable().describe("null if you haven't asked"),
      }),
      execute: run("prepare_visit", async (a: any) => {
        const missing: string[] = [];
        // "145 Beach, unit 92nd Street" is really one street name that got split.
        if (a.unit && /\b(street|st|avenue|ave|road|rd|boulevard|blvd|place|pl|drive|dr|lane|ln|court|ct|parkway|terrace)\b\.?$/i.test(a.unit.trim())) { a.street = `${a.street.replace(/[,\s]+$/, "")} ${a.unit.trim()}`; a.unit = null; }
        if (a.property_type === "commercial") return { error: "Summit Air only does residential work. Don't book. Explain kindly." };
        if (a.property_type === "not_asked") missing.push("whether it's a residential address or a business");
        if ((a.issue_type === "no_heat" || a.issue_type === "no_ac") && a.someone_at_risk === null) missing.push("whether anyone is at risk");
        // Whose account is this, really? Check again with the details being booked, so one person's account can't carry another's visit.
        const acct = state.lookup, acctName = (a.account_name ?? a.name) as string;
        const stillThem = acct?.customerId && acct.first && acct.last && acct.street && acctName.trim().toLowerCase().split(/\s+/)[0] === acct.first.toLowerCase() && acctName.trim().toLowerCase().endsWith(acct.last.toLowerCase()) && fsm.streetKey(a.street) === fsm.streetKey(acct.street);
        if (!stillThem) {
          const m = await matchAccount(acctName, a.street, a.unit, a.zip);
          if (m) await save({ lookup: await asLookup(m, input.callId) });
          else if (acct?.customerId) await save({ lookup: { customerId: null, member: "unverified", phone: null } });
        }
        if (a.callback_phone === "on_file" && !state.lookup?.phone) return { error: "There's no number on file for this name and address. Ask for a callback number." };
        // "Use mine" often arrives as the last four digits, or in words. If it points at the number they're calling from, that's the number.
        const given = String(a.callback_phone ?? ""), tail = given.replace(/\D/g, "");
        const theirs = !!c.callerPhone && (given === "caller_id" || /caller|calling|same|mine|this (?:one|number)/i.test(given) || (tail.length >= 2 && tail.length < 10 && c.callerPhone.endsWith(tail)));
        const phone = theirs ? c.callerPhone : given === "on_file" ? phoneDigits(state.lookup?.phone) : phoneDigits(given); if (!phone) missing.push("a ten-digit callback number");
        if (!/\d/.test(a.street) || a.street.trim().length < 5) missing.push("a full street address");
        // The AI can fill in "not sure" without asking. Check the conversation itself.
        const all = (role: string) => input.messages.filter((m) => m.role === role && !isQuietNote(m.content)).map((m) => m.content).join("\n");
        // A made-up or misheard address has to be questioned once before it's read back.
        await lookUpAddress(call, a.street, a.unit, a.zip, log).catch(() => null);
        await acceptSpelledAddress(call, input.messages, log).catch(() => {});
        const addr = state.address ?? null;
        // Book the real spelling, not the misheard one.
        if (addr?.real === "yes" && addr.verified) a.street = addr.verified;
        if (addr && !addr.onFile && (addr.real === "near" || addr.real === "no") && askedAboutAddress(addr, all("assistant")))
          return { error: `We can't confirm ${a.street} is a real address, so this can't be booked. Say someone from the office will call to get it scheduled, confirm the best number, and use create_callback with reason "check_address". If they gave a different address, use prepare_visit with that one.` };
        if (addr && !addr.onFile && (addr.real === "near" || addr.real === "no"))
          missing.push(`to check the address: say "I'm not finding that address. Can you spell the street name for me?"`);
        missing.push(...neverAsked({ agent: all("assistant"), caller: all("user"), issue: a.issue_type, accountFound: !!state.lookup?.customerId || !!state.address?.onFile, systemOnFile: !!state.lookup?.history?.last?.system, access: a.access_notes }));
        // The technician needs the caller's name, not the account holder's.
        const own = String(call.facts.name ?? ""), ownFirst = own.trim().split(/\s+/)[0]?.toLowerCase(), givenFirst = a.name.trim().split(/\s+/)[0]?.toLowerCase();
        if (ownFirst && givenFirst && ownFirst !== givenFirst && state.lookup?.first?.toLowerCase() === givenFirst) return { error: `The caller's own name is ${own}. Put that in name, and the account holder in account_name.` };
        if (a.issue_type !== "maintenance" && (!a.started.trim() || /not asked/i.test(a.started))) missing.push("when the problem started");
        if (a.name.trim().length < 2) missing.push("their name");
        if (!a.system_type.trim()) missing.push("the type of system"); if (!a.access_notes.trim()) missing.push("how to get in");
        if (!zipWasSaid(a.zip, input.messages, call.facts.zip)) return { error: "The caller hasn't given that ZIP. Don't guess one. Ask for their five-digit ZIP code." };
        const area = serviceArea(a.zip); if (area.status !== "in") return { error: "That ZIP isn't confirmed in our area. Check it with find_times." };
        if (missing.length) return { ready: false, still_need: [...new Set(missing)], note: "Ask for the first one now. Don't make up an answer." };
        const slot = state.offered?.find((s) => s.id === a.slot_id);
        if (!slot) return { error: "Use a slot_id from find_times." };
        // Times found this very turn haven't been offered yet, so the caller can't have picked one.
        if (slot.turn === turn && !slot.named) return { error: "The caller hasn't heard these times yet. Offer one or two and wait for them to pick." };
        const rated = rateUrgency({ issue: a.issue_type, vulnerable: a.someone_at_risk, now }).urgency;
        const urgency = call.urgency === "priority" ? "priority" : rated;
        if (slot.borough !== area.borough || (slot.priority && urgency !== "priority")) return { error: "The address or problem changed since those times were found. Use find_times again." };
        const onFile = state.lookup?.member;
        const memberStatus = onFile && onFile !== "unverified" ? onFile : a.says_member || state.address?.onFile ? "unverified" : "not_member";
        a.unit = a.unit ? a.unit.replace(/^\s*(apartment|apt\.?|unit|suite|#)\s*/i, "").trim() || null : null;
        const visit = { slotId: slot.id, label: slot.label, customerId: state.lookup?.customerId ?? null, name: a.name.trim(), phone, street: a.street.trim(), unit: a.unit, borough: area.borough!, zip: a.zip.replace(/\D/g, ""), issueType: a.issue_type, issue: a.issue, systemType: a.system_type, accessNotes: a.access_notes, started: a.started, occupants: a.who_is_at_risk ?? (a.someone_at_risk ? "Someone at risk" : null), memberStatus, urgency };
        // The technician gets what's on file plus anything new. Casey never sees or says the notes on file.
        visit.accessNotes = withAccessOnFile(state.lookup?.access, a.access_notes);
        const readBack = `So that's ${slot.label}, at ${a.street.trim()}${a.unit ? `, unit ${a.unit}` : ""}, in ${area.borough}, and we'll reach you at the number ending in ${sayDigits(phone!.slice(-4))}. Is that all right?`;
        // If the agent already read back this exact visit and the caller said yes, don't make them hear it twice.
        const alreadyRead = heardReadBack(c.lastAgent, { label: slot.label, street: a.street, unit: a.unit, phone: phone! }), saidYes = clearYes(said);
        if (alreadyRead && saidYes) {
          await save({ prepared: { turn: turn - 1, readBack, visit } });
          return { ready: true, note: "They already heard this read back and said yes. Use confirm_visit now. Don't read it back again." };
        }
        await save({ prepared: { turn, readBack, visit } });
        // Code says the read-back, so it's always exactly what will be saved.
        c.onReadBack(readBack);
        return { ready: true, note: "The read-back was just spoken. Stop and wait for their answer." };
      }),
    }),

    confirm_visit: tool({
      description: "Books the prepared visit. Use only after the caller said yes to the read-back.",
      inputSchema: z.object({}),
      execute: run("confirm_visit", async () => {
        if (!said) return { error: "The caller hasn't answered yet." };
        if (state.visitId) return { booked: true, visit: state.visitId, note: `The only visit booked is ${state.prepared?.visit.label ?? "the first one"}. Nothing else changed.` };
        const p = state.prepared;
        if (!p) return { error: "Nothing prepared. Use prepare_visit first." };
        // The read-back and the yes can't happen in the same turn.
        if (turn <= p.turn) return { error: "Say the read-back and wait for the caller to answer." };
        // Only book exactly what was read back, and only on a clear yes.
        if (!heardReadBack(c.lastAgent, p.visit as any)) {
          // They said yes to something else (or to "are you there?"). Read it back for real, then wait.
          await save({ prepared: { ...p, turn } });
          c.onReadBack(`Just to make sure I have it right. ${p.readBack}`);
          return { error: "Not booked yet. The read-back was just spoken again. Stop and wait." };
        }
        if (!clearYes(said)) return { error: "That wasn't a clear yes. Answer them, then ask if the visit is right." };
        const r = await fsm.bookVisit({ callId: input.callId, ...(p.visit as any) });
        if (!r.ok) { await save({ prepared: null, offered: (state.offered ?? []).filter((o) => o.id !== p.visit.slotId) }); return { booked: false, reason: "Someone just took that time.", note: "Apologize, use find_times again and offer another." }; }
        await sql`delete from servicetitan.callbacks where call_id = ${input.callId} and summary like 'The agent promised a call back%'`;
        await Promise.all([save({ visitId: r.id, ...(state.callback === "other" ? { callback: null } : {}) }), store.setOutcome(input.callId, p.visit.urgency === "priority" ? "booked_priority" : "booked")]);
        // Code says it, so it's exact, and Casey can't book and hang up in one breath.
        c.onBooked("You're all set, your visit is booked. The technician will call on the way. Is there anything else I can help with?");
        return { booked: true, visit: r.id, when: p.visit.label, note: "They were just told, and asked if there's anything else. Stop and wait." };
      }),
    }),

    create_callback: tool({
      description: "Asks the office to call the caller back. Use when they want a person, are upset, are on a county line, when there are no times, to change or cancel a booking, about billing, a late technician or a complaint, after a system failure, or for safety follow-up.",
      inputSchema: z.object({ reason: z.enum(["wants_person", "upset", "check_area", "check_address", "no_times", "change_booking", "system_failure", "commercial", "safety", "spanish", "billing", "running_late", "complaint", "cancel", "other"]), name: z.string().nullable(), phone: z.string().nullable(), summary: z.string() }),
      execute: run("create_callback", async (a: any) => {
        const number = phoneDigits(a.phone) ?? phoneDigits(state.lookup?.phone) ?? c.callerPhone;
        if (!number && a.reason !== "safety" && a.reason !== "commercial") return { created: false, error: "We don't have a number to call. Ask for their name and best number, then try again." };
        const id = await fsm.createCallback({ callId: input.callId, reason: a.reason, name: a.name, phone: number, summary: String(a.summary).slice(0, 300) });
        await save({ callback: a.reason });
        if (!state.visitId && !state.danger) await store.setOutcome(input.callId, a.reason === "commercial" ? "declined_commercial" : "callback");
        return { created: true, id, note: "Say the office will call back. Don't promise an exact time." };
      }),
    }),
  };
}
