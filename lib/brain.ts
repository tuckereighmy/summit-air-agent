/**
 * One caller turn, start to finish:
 *   1. Safety check in plain code, before any AI.
 *   2. Reply: the model talks and uses our tools.
 *   3. Notes: a second, smaller model reads the same words and fills in the
 *      job details beside the call, so note-taking never slows the reply.
 * Every step is written to the dashboard.
 */
import { createHash } from "node:crypto";
import { gateway, generateText, isStepCount, jsonSchema, Output, streamText, tool } from "ai";
import { z } from "zod";
import { fireAlert } from "./alerts";
import { buildInstructions } from "./prompt";
import { DANGER_SCRIPT, detectDanger, digitSpeaker, ISSUE_TYPES, phoneDigits, rateUrgency, sayDigits, seasonMismatch, serviceArea, type Danger, unsayDigits } from "./rules";
import * as fsm from "./servicetitan";
import * as store from "./store";

export const REPLY_MODEL = process.env.REPLY_MODEL || "openai/gpt-4.1";
const NOTES_MODEL = process.env.NOTES_MODEL || "openai/gpt-5.4-mini";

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
  .update(buildInstructions.toString() + buildInstructions({ now: new Date(0), callerPhone: null, callerIdMatch: [], facts: {}, urgency: null, urgencyReason: null, visitId: null, danger: null, account: null, offered: [], prepared: null }))
  .digest("hex").slice(0, 5)}`;

const notesSchema = z.object({
  issue_type: z.enum(ISSUE_TYPES).nullable(),
  issue: z.string().nullable().describe("The problem in the caller's words, under 15 words"),
  started: z.string().nullable(),
  property_type: z.enum(["residential", "commercial"]).nullable(),
  someone_at_risk: z.boolean().nullable().describe("true if anyone at the home is elderly, an infant or very young, pregnant, or has a medical condition. false only if the caller said nobody is. null if not discussed."),
  who_is_at_risk: z.string().nullable(),
  name: z.string().nullable(), callback_phone: z.string().nullable(),
  street: z.string().nullable(), unit: z.string().nullable(), zip: z.string().nullable(),
  says_member: z.boolean().nullable(), renter: z.boolean().nullable(),
  system: z.string().nullable(), access: z.string().nullable(),
});
const NOTES_PROMPT = `You take notes for an HVAC dispatcher from a live phone call. Fill in only what the caller said or clearly confirmed. Use null for anything not said. Never guess. issue_type: no_heat and no_ac mean it isn't working at all; weak_heat and weak_ac mean it runs but poorly; maintenance is a routine tune-up with nothing broken. If the caller corrects themselves (said AC, meant heat), use the correction. An apartment or house is residential. A store, office, restaurant, or a landlord's whole building is commercial. Judge risk by meaning, not just exact words: "my mom's eighty two", "my wife has COPD", "we have a newborn" are all true.`;

/** Cartesia's silence prompts, not anything a caller said. */
export const isQuietNote = (t: string) => /do not mention this instruction/i.test(t) || /^the (user|caller) has gone quiet/i.test(t.trim());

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
  const danger = detectDanger(said, lastAgent);
  const alreadyWarned = messages.some((m) => m.role === "assistant" && Object.values(DANGER_SCRIPT).some((s) => m.content.includes(s.slice(0, 60))));
  if (danger && !alreadyWarned) {
    ev.text(DANGER_SCRIPT[danger]);
    const spokenMs = since();
    ev.done?.();
    try {
      await store.openCall(callId, { source: input.source, callerId: input.callerId, version: VERSION });
      log("heard", { text: said });
      await markDanger(callId, danger, said, input);
      log("rule", { rule: `Safety: ${danger}`, because: said });
      log("said", { text: DANGER_SCRIPT[danger], scripted: true }, spokenMs);
    } catch (e) { console.error("danger record failed", e); }
    await Promise.all([...logs, ...(input.pending ?? [])]);
    return;
  }

  const callerPhone = phoneDigits(input.callerId);
  const [call, callerIdMatch] = await Promise.all([
    store.openCall(callId, { source: input.source, callerId: input.callerId, version: VERSION }),
    fsm.findByPhone(callerPhone).catch(() => []),
  ]);
  // Find their account ourselves once we have a name and an address that agree. The model doesn't have to remember to.
  if (!call.state.lookup?.customerId && !call.state.danger && call.facts.name && (call.facts.street || call.facts.zip)) {
    const [first, ...rest] = String(call.facts.name).trim().toLowerCase().split(/\s+/); const last = rest.at(-1);
    const same = (m: fsm.CustomerMatch) => m.firstName.toLowerCase() === first && (!last || m.lastName.toLowerCase() === last);
    let found = call.facts.street ? (await fsm.findByAddress(call.facts.street, call.facts.unit ?? null, call.facts.zip ?? null).catch(() => [])).filter(same) : [];
    if (!found.length && last && call.facts.zip) found = (await fsm.findByName(first, last, String(call.facts.zip).replace(/\D/g, "")).catch(() => [])).filter(same);
    if (found.length === 1) {
      call.state.lookup = { customerId: found[0].customerId, member: found[0].member, phone: found[0].phone };
      await store.patchState(callId, { lookup: call.state.lookup });
      log("rule", { rule: "Account found", because: "Name and address both match a customer on file" });
    }
  }
  const dbMs = since();
  if (said) log("heard", { text: said });
  if (quiet) log("quiet", { note: "The caller went quiet" });

  // ── 3. Notes run beside the reply. ──
  const notes = said ? takeNotes(input, call, turn, now, log).catch((e) => log("error", { where: "notes", message: String(e?.message ?? e).slice(0, 200) })) : null;

  // ── 2. Reply. ──
  const instructions = buildInstructions({
    now, callerPhone, callerIdMatch, facts: call.facts, urgency: call.urgency, urgencyReason: call.urgency_reason,
    visitId: call.state.visitId ?? null, danger: call.state.danger ?? null,
    account: call.state.lookup?.customerId && call.state.lookup.phone ? { member: call.state.lookup.member, ending: sayDigits(call.state.lookup.phone.slice(-4)) } : null,
    offered: call.state.offered ?? [],
    prepared: call.state.prepared ? { readBack: call.state.prepared.readBack, label: call.state.prepared.visit.label, street: call.state.prepared.visit.street } : null,
  });
  let full = "", firstMs = 0, escalated = false, finished = false;
  const out = digitSpeaker((t) => { if (!firstMs) firstMs = since(); full += t; ev.text(t); });
  const say = (t: string) => { if (t && !escalated && !finished) out.push(t); };

  try {
    const tools: Record<string, any> = makeTools({ input, call, turn, said, lastAgent, callerPhone, callerIdMatch, now, log, onDanger: (d) => {
      if (!alreadyWarned) { out.flush(); say((full && !/\s$/.test(full) ? " " : "") + DANGER_SCRIPT[d]); out.flush(); }
      escalated = true;
    }, onReadBack: (line) => { out.flush(); say((full && !/\s$/.test(full) ? " " : "") + line); out.flush(); finished = true; } });
    // Silence is never a yes: nothing can be looked up or booked on a quiet turn.
    if (quiet) for (const k of Object.keys(tools)) delete tools[k];
    if (call.state.danger) for (const k of ["find_times", "prepare_visit", "confirm_visit", "lookup_member", "report_danger"]) delete tools[k];
    for (const p of input.passThrough) tools[p.name] = tool({ description: p.description ?? p.name, inputSchema: jsonSchema(p.parameters ?? { type: "object", properties: {} }) });

    const result = streamText({
      model: gateway(REPLY_MODEL), instructions, tools, temperature: 0.4, maxOutputTokens: 260, maxRetries: 1,
      messages: messages.length ? messages.map((m) => (m.role === "user" && isQuietNote(m.content) ? { ...m, content: "(Silence on the line. In a few words, check they're still there. If they were answering a question, gently repeat it.)" } : m)) : [{ role: "user", content: "(The call just connected.)" }],
      stopWhen: [isStepCount(5), () => finished || escalated], abortSignal: signal,
    });
    let pendingEnd: { name: string; args: unknown } | null = null;
    for await (const part of result.stream) {
      if (part.type === "text-delta") say(part.text);
      // Never leave the caller in silence while a tool runs.
      else if (part.type === "tool-input-start" && !full.trim() && FILLER[part.toolName]) { say(`${pick(FILLER[part.toolName], turn)} `); }
      else if (part.type === "finish-step") say(" ");
      else if (part.type === "tool-call" && input.passThrough.some((p) => p.name === part.toolName)) pendingEnd = { name: part.toolName, args: part.input };
      else if (part.type === "error") throw part.error;
    }
    if (!escalated) out.flush();
    if (pendingEnd && !escalated) { ev.toolCall(pendingEnd.name, pendingEnd.args); log("phone", { action: pendingEnd.name }); }
    if (!full.trim() && !pendingEnd) { say("Sorry, I missed that. Could you say it one more time? "); out.flush(); log("error", { where: "reply", message: "Model returned nothing" }); }
  } catch (e: any) {
    if (signal?.aborted) log("interrupted", { heardSoFar: full });
    else {
      log("error", { where: "reply", message: String(e?.message ?? e).slice(0, 300) });
      if (!full.trim()) { say("Sorry, I'm having trouble on my end. Could you say that one more time? "); out.flush(); }
    }
  }
  ev.done?.();
  log("said", { text: full.trim() }, firstMs || undefined);
  log("timing", { database: dbMs, firstWords: firstMs, total: since() });
  await notes;
  await Promise.all([...logs, ...(input.pending ?? [])]);
}

const background = (input: TurnInput, p: Promise<unknown>) => void (input.pending ??= []).push(p.catch((e) => console.error("background", e?.message)));

const FILLER: Record<string, string[]> = {
  find_times: ["Let me check our times.", "Let me see what's open."],
  prepare_visit: ["Okay.", "All right."],
  confirm_visit: ["Okay, booking that now.", "Great, one moment."],
  create_callback: ["Okay, let me set that up."],
  lookup_member: ["Let me look that up."],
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
  if (alert.waiting && opts.hasAddress) background(input, fireAlert(alert.id, input.source));
}

async function takeNotes(input: TurnInput, call: store.CallRow, turn: number, now: Date, log: (k: string, d: unknown, ms?: number) => void) {
  const t0 = performance.now();
  const convo = `Today is ${now.toDateString()}.\n` + input.messages.filter((m) => !isQuietNote(m.content)).map((m) => `${m.role === "user" ? "Caller" : "Agent"}: ${m.content}`).join("\n");
  const { output } = await generateText({
    model: gateway(NOTES_MODEL), instructions: NOTES_PROMPT, prompt: convo,
    output: Output.object({ schema: notesSchema }), maxOutputTokens: 500, maxRetries: 1,
  });
  const facts = Object.fromEntries(Object.entries(output).filter(([, v]) => v !== null && v !== ""));
  const { sql } = await import("./db");
  await sql`update dashboard.calls set facts = facts || ${JSON.stringify(facts)}::jsonb, facts_turn = ${turn} where id = ${input.callId} and facts_turn <= ${turn}`;
  log("notes", facts, Math.round(performance.now() - t0));
  if (call.state.danger || !output.issue_type || output.property_type === "commercial") return;
  // Don't rate it while it's unclear whether they mean the heat or the AC.
  if (seasonMismatch(output.issue_type, now) && turn < 2) return;
  const { urgency, reason } = rateUrgency({ issue: output.issue_type, vulnerable: output.someone_at_risk, now });
  if (urgency === "priority") {
    const who = output.who_is_at_risk ? ` (${output.who_is_at_risk})` : "";
    const where = output.street ? `${output.street}${output.unit ? `, unit ${output.unit}` : ""}${output.zip ? `, ZIP ${output.zip.split("").join(" ")}` : ""}` : "Address not given yet";
    await markPriority(input.callId, reason + who, `${reason}${who}. ${where}.${output.name ? ` Caller is ${output.name}.` : ""}`, { hasAddress: !!output.street, better: true }, input, log);
    // The reason can get more serious after the first flag, so keep it current.
    const { sql: q } = await import("./db");
    await q`update dashboard.calls set urgency_reason = ${reason + who} where id = ${input.callId} and urgency = 'priority'`;
  } else await store.raiseUrgency(input.callId, urgency, reason);
}

function makeTools(c: {
  input: TurnInput; call: store.CallRow; turn: number; said: string; lastAgent: string; callerPhone: string | null; callerIdMatch: fsm.CustomerMatch[]; now: Date;
  log: (k: string, d: unknown, ms?: number) => void; onDanger: (d: Danger) => void; onReadBack: (line: string) => void;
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
        const first = a.first_name.trim().toLowerCase(), last = a.last_name?.trim().toLowerCase();
        // A record only counts if the name matches too. An address alone proves nothing.
        const same = (m: fsm.CustomerMatch) => m.firstName.toLowerCase() === first && (!last || m.lastName.toLowerCase() === last);
        let found = c.callerIdMatch.filter(same);
        if (!found.length && a.street) found = (await fsm.findByAddress(a.street, a.unit, a.zip)).filter(same);
        if (!found.length && last && a.zip) found = (await fsm.findByName(first, last, a.zip.replace(/\D/g, ""))).filter(same);
        if (found.length === 1) {
          const m = found[0];
          await save({ lookup: { customerId: m.customerId, member: m.member, phone: m.phone } });
          return { found: true, membership: m.member, number_on_file_ending: sayDigits(m.phone.slice(-4)), note: `${m.member === "expired" ? "Their membership has lapsed. Mention it gently. The office can renew it. " : ""}Offer to use the number on file. Don't read back anything else.` };
        }
        await save({ lookup: { customerId: null, member: "unverified", phone: null } });
        return { found: false, note: last && (a.zip || a.street) ? "No match for that name. Don't say what we do or don't have. Book anyway, say the office will confirm their account, and get a callback number." : "Not enough to match yet. You can look them up, you just need a bit more: ask for their last name and address, then look again." };
      }),
    }),

    find_times: tool({
      description: "Finds open visit times. Use once you know the problem, the ZIP, and (if there's no heat or AC) whether anyone is at risk.",
      inputSchema: z.object({
        zip: z.string(), issue_type: z.enum(ISSUE_TYPES),
        someone_at_risk: z.boolean().nullable().describe("null if you haven't asked"),
        not_before: z.string().nullable().describe("YYYY-MM-DD if they asked for a later day, otherwise null"),
        part_of_day: z.enum(["any", "morning", "afternoon", "evening"]).describe("Use when they ask for daytime or say a time doesn't work. 'any' finds the soonest."),
        season_checked: z.boolean().describe("true only if the problem doesn't fit the season (AC in winter, heat in summer) and the caller has confirmed which one they mean. Otherwise false."),
      }),
      execute: run("find_times", async (a: { zip: string; issue_type: (typeof ISSUE_TYPES)[number]; someone_at_risk: boolean | null; not_before: string | null; part_of_day: fsm.PartOfDay; season_checked: boolean }) => {
        if (seasonMismatch(a.issue_type, now) && !a.season_checked) return { error: "That doesn't fit the season. First ask whether it's the heat or the AC that's out." };
        if ((a.issue_type === "no_heat" || a.issue_type === "no_ac") && a.someone_at_risk === null) return { error: "First ask if anyone there is elderly, very young, or has a medical condition." };
        const area = serviceArea(a.zip);
        if (area.status === "bad_zip") return { error: "That isn't a five-digit ZIP. Ask again." };
        if (area.status === "out") return { in_area: false, note: "Outside Summit Air's area. Apologize, don't book. If it's urgent, suggest calling another local company now." };
        if (area.status === "check") return { in_area: "unsure", note: "This ZIP is on a county line. Don't book. Use create_callback with reason 'check_area' and say the office will confirm quickly." };
        const { urgency, reason } = rateUrgency({ issue: a.issue_type, vulnerable: a.someone_at_risk, now });
        if (urgency === "priority") await markPriority(input.callId, reason, `${reason}. ZIP ${a.zip}.`, { hasAddress: false, better: false }, input, log);
        else await store.raiseUrgency(input.callId, urgency, reason);
        const after = a.not_before ? new Date(`${a.not_before}T05:00:00Z`) : undefined;
        const slots = await fsm.openSlots({ borough: area.borough!, priority: urgency === "priority", after, part: a.part_of_day });
        await save({ offered: slots.map(({ id, label }) => ({ id, label })) });
        if (!slots.length) return { slots: [], note: "Nothing open for that. Try part_of_day 'any' or a later day first. If there's still nothing, use create_callback with reason 'no_times'." };
        return { priority: urgency === "priority", slots: slots.map(({ id, label }) => ({ slot_id: id, time: label })), note: "Offer one or two. These are only the first matches. If none work, ask when is better and search again with part_of_day or not_before." };
      }),
    }),

    prepare_visit: tool({
      description: "Checks that you have everything and returns the read-back to say. This does NOT book.",
      inputSchema: z.object({
        slot_id: z.string(), name: z.string(), callback_phone: z.string().describe("Ten digits, or 'caller_id' if they said the number they're calling from is best, or 'on_file' if they chose the number on file"), street: z.string().describe("Number and street"),
        unit: z.string().nullable(), zip: z.string(), property_type: z.enum(["residential", "commercial", "not_asked"]),
        issue_type: z.enum(ISSUE_TYPES), issue: z.string().describe("What a technician should know, one line"),
        system_type: z.string().describe("Such as gas furnace, boiler, central AC, window unit, heat pump, or 'not sure'"),
        access_notes: z.string().describe("Buzzer, gate, pets, or 'none'"),
        someone_at_risk: z.boolean().nullable(), who_is_at_risk: z.string().nullable(),
        says_member: z.boolean().nullable().describe("null if you haven't asked"),
      }),
      execute: run("prepare_visit", async (a: any) => {
        const missing: string[] = [];
        // "145 Beach, unit 92nd Street" is really one street name that got split.
        if (a.unit && /\b(street|st|avenue|ave|road|rd|boulevard|blvd|place|pl|drive|dr|lane|ln|court|ct|parkway|terrace)\b\.?$/i.test(a.unit.trim())) { a.street = `${a.street.replace(/[,\s]+$/, "")} ${a.unit.trim()}`; a.unit = null; }
        if (a.property_type === "commercial") return { error: "Summit Air only serves homes. Don't book. Explain kindly." };
        if (a.property_type === "not_asked") missing.push("whether it's a home or a business");
        if (a.says_member === null && !state.lookup?.customerId) missing.push("whether they're a member");
        if ((a.issue_type === "no_heat" || a.issue_type === "no_ac") && a.someone_at_risk === null) missing.push("whether anyone is at risk");
        const phone = a.callback_phone === "caller_id" ? c.callerPhone : a.callback_phone === "on_file" ? phoneDigits(state.lookup?.phone) : phoneDigits(a.callback_phone); if (!phone) missing.push("a ten-digit callback number");
        if (!/\d/.test(a.street) || a.street.trim().length < 5) missing.push("a full street address");
        if (a.name.trim().length < 2) missing.push("their name");
        if (!a.system_type.trim()) missing.push("the type of system"); if (!a.access_notes.trim()) missing.push("how to get in");
        const area = serviceArea(a.zip); if (area.status !== "in") return { error: "That ZIP isn't confirmed in our area. Check it with find_times." };
        if (missing.length) return { ready: false, still_need: missing };
        // Don't rely on the model remembering to look up membership.
        if (!state.lookup?.customerId) {
          const [first, ...rest] = a.name.trim().toLowerCase().split(/\s+/); const last = rest.at(-1) ?? "";
          let found = c.callerIdMatch.filter((m) => m.firstName.toLowerCase() === first && (!last || m.lastName.toLowerCase() === last));
          if (!found.length && last) found = await fsm.findByName(first, last, a.zip.replace(/\D/g, ""));
          if (!found.length) found = (await fsm.findByAddress(a.street, a.unit, a.zip)).filter((m) => m.firstName.toLowerCase() === first && (!last || m.lastName.toLowerCase() === last));
          if (found.length === 1) await save({ lookup: { customerId: found[0].customerId, member: found[0].member, phone: found[0].phone } });
        }
        const slot = state.offered?.find((s) => s.id === a.slot_id);
        if (!slot) return { error: "Use a slot_id from find_times." };
        const { urgency } = rateUrgency({ issue: a.issue_type, vulnerable: a.someone_at_risk, now });
        const onFile = state.lookup?.member;
        const memberStatus = onFile && onFile !== "unverified" ? onFile : a.says_member ? "unverified" : "not_member";
        a.unit = a.unit ? a.unit.replace(/^\s*(apartment|apt\.?|unit|suite|#)\s*/i, "").trim() || null : null;
        const visit = { slotId: slot.id, label: slot.label, customerId: state.lookup?.customerId ?? null, name: a.name.trim(), phone, street: a.street.trim(), unit: a.unit, borough: area.borough!, zip: a.zip.replace(/\D/g, ""), issueType: a.issue_type, issue: a.issue, systemType: a.system_type, accessNotes: a.access_notes, occupants: a.who_is_at_risk ?? (a.someone_at_risk ? "Someone at risk" : null), memberStatus, urgency };
        const readBack = `So that's ${slot.label}, at ${a.street.trim()}${a.unit ? `, unit ${a.unit}` : ""}, and we'll reach you at the number ending in ${sayDigits(phone!.slice(-4))}. Is that all right?`;
        // If the agent already read back this exact address, time and number, and the caller said yes, don't make them hear it twice.
        const flat = (t: string) => t.toLowerCase().replace(/\b12\s*am\b/g, "midnight").replace(/\b12\s*pm\b/g, "noon").replace(/[^a-z0-9]/g, "");
        const heard = flat(unsayDigits(c.lastAgent)), hours = flat(slot.label.slice(slot.label.indexOf("between"))), day = flat(slot.label.split(",")[1] ?? slot.label);
        const alreadyRead = [flat(a.street), hours, day, phone!.slice(-4), ...(a.unit ? [flat(a.unit)] : [])].every((x) => heard.includes(x));
        const saidYes = /^\s*(uh[, ]*|um[, ]*)?(yes|yeah|yep|yup|correct|that'?s right|right|perfect|sounds good|sure|okay|ok)\b/i.test(said) && !/\b(but|actually|wait|except|no|not|change|wrong)\b/i.test(said);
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
        if (state.visitId) return { booked: true, visit: state.visitId, note: "Already booked." };
        const p = state.prepared;
        if (!p) return { error: "Nothing prepared. Use prepare_visit first." };
        // The read-back and the yes can't happen in the same turn.
        if (turn <= p.turn) return { error: "Say the read-back and wait for the caller to answer." };
        // Only book what was actually read back. If the agent improvised or the details changed, start over.
        if (!c.lastAgent.toLowerCase().includes(String(p.visit.street).toLowerCase())) return { error: "Your last line didn't read back the prepared visit. If anything changed, use prepare_visit again, then say its read-back." };
        if (/^\s*(no|nope|wait|hold on|actually|that'?s wrong|not quite)\b/i.test(said) && !/\b(yes|that'?s right|correct)\b/i.test(said)) return { error: "That sounded like a no. Ask what to change, then prepare again." };
        const r = await fsm.bookVisit({ callId: input.callId, ...(p.visit as any) });
        if (!r.ok) { await save({ prepared: null }); return { booked: false, reason: "Someone just took that time.", note: "Apologize, use find_times again and offer another." }; }
        await Promise.all([save({ visitId: r.id }), store.setOutcome(input.callId, p.visit.urgency === "priority" ? "booked_priority" : "booked")]);
        return { booked: true, visit: r.id, when: p.visit.label, note: "Tell them it's booked and what happens next: the technician calls on the way." };
      }),
    }),

    create_callback: tool({
      description: "Asks the office to call the caller back. Use when they want a person, are upset, are on a county line, when there are no times, to change a booking, after a system failure, or for safety follow-up.",
      inputSchema: z.object({ reason: z.enum(["wants_person", "upset", "check_area", "no_times", "change_booking", "system_failure", "commercial", "safety", "other"]), name: z.string().nullable(), phone: z.string().nullable(), summary: z.string() }),
      execute: run("create_callback", async (a: any) => {
        const id = await fsm.createCallback({ callId: input.callId, reason: a.reason, name: a.name, phone: phoneDigits(a.phone) ?? c.callerPhone, summary: a.summary });
        if (!state.visitId && !state.danger) await store.setOutcome(input.callId, a.reason === "commercial" ? "declined_commercial" : "callback");
        return { created: true, id, have_number: Boolean(phoneDigits(a.phone) ?? c.callerPhone), note: "Say the office will call back. Don't promise an exact time." };
      }),
    }),
  };
}
