/**
 * Two Cartesia agents talk to each other. Both think with Cartesia's own models,
 * so nothing here uses AI Gateway. Casey's tools run our real booking code.
 * This is NOT the live Casey: it skips our safety check and truth checks before
 * each reply. It reports where that safety check would have fired.
 *   npx tsx scripts/cartesia-test.ts elder gas-and-heat
 */
import { config } from "dotenv";
config({ path: [".env.local", ".env.development.local"], quiet: true });
import { z } from "zod";
import { makeTools, type Msg } from "../lib/brain";
import { sql } from "../lib/db";
import { buildInstructions, GREETING } from "../lib/prompt";
import { detectDanger } from "../lib/rules";
import * as store from "../lib/store";
import { cleanup, S } from "./test-calls";

const KEY = process.env.CARTESIA_API_KEY!, V = "2026-08-14", FRAME = 1920;
async function api(method: string, path: string, body?: unknown): Promise<any> {
  const r = await fetch(`https://api.cartesia.ai${path}`, { method, headers: { "X-API-Key": KEY, "Cartesia-Version": V, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); if (!r.ok) throw new Error(`${method} ${path} ${r.status} ${t.slice(0, 300)}`); return t ? JSON.parse(t) : {};
}
const TAG = "Summit Air practice: ";
/** Cartesia's tool parameters can't be "this or nothing", so those become optional. */
function params(schema: z.ZodType) {
  const j: any = z.toJSONSchema(schema), required: string[] = [];
  const properties = Object.fromEntries(Object.entries<any>(j.properties ?? {}).map(([k, v]) => {
    // Nullable fields come through as type: ["string","null"] or as anyOf.
    const list = Array.isArray(v.type) ? v.type : null, nullable = !!list?.includes("null") || !!v.anyOf;
    if (!nullable) required.push(k);
    const p = v.anyOf?.find((x: any) => x.type !== "null") ?? { ...v, type: list ? list.find((x: string) => x !== "null") : v.type };
    return [k, { type: p.type ?? "string", ...(p.enum ? { enum: p.enum.filter((x: unknown) => x !== null) } : {}), description: v.description ?? p.description ?? k.replaceAll("_", " ") }];
  }));
  return { type: "object", properties, required };
}
async function agent(name: string, config: object) {
  const found = (await api("GET", "/v1/agents?limit=100")).data.find((a: any) => a.name === TAG + name);
  if (found) { await api("PATCH", `/v1/agents/${found.id}`, { config }); return found.id as string; }
  return (await api("POST", "/v1/agents", { name: TAG + name, config })).id as string;
}

async function play(id: string) {
  const s = S.find((x) => x.id === id); if (!s) throw new Error(`no caller ${id}`);
  const callId = `test-cart${id}-${Date.now()}`, call = await store.openCall(callId, { source: "test", callerId: s.callerId ?? null, version: "cartesia-only" });
  const messages: Msg[] = [], now = new Date(); let line = "", danger: string | null = null, toolCount = 0;
  const makeFor = () => { const spoken = messages.filter((m) => m.role === "user"); return makeTools({ input: { callId, source: "test", callerId: s.callerId ?? null, messages, passThrough: [] }, call, turn: spoken.length, said: spoken.at(-1)?.content ?? "", lastAgent: messages.filter((m) => m.role === "assistant").at(-1)?.content ?? "", callerPhone: null, callerIdMatch: [], now, log: () => {}, onDanger: () => { line = "Tell them to get everyone out now and call nine one one from outside."; }, onReadBack: (l) => { line = l; }, onBooked: (l) => { line = l; } }) as Record<string, any>; };
  const defs = makeFor(), existing = (await api("GET", "/v1/agents/tools?limit=100")).data, tools: { id: string }[] = [];
  for (const [name, t] of Object.entries(defs)) {
    const full = `sa_${name}`, body = { name: full, description: t.description, pre_tool_speech: "auto", execution_mode: "immediate", expects_response: true, response_timeout_secs: 15, parameters: params(t.inputSchema) };
    const f = existing.find((x: any) => x.name === full); tools.push({ id: f ? f.id : (await api("POST", "/v1/agents/tools", { type: "client", ...body })).id }); if (f) await api("PATCH", `/v1/agents/tools/${f.id}`, body);
  }
  const base = { timezone: "America/New_York", language: { primary: "en", additional: ["es"] }, speculative_generation: false, system_tools: { end_call: {} } };
  const casey = await agent("Casey", { ...base, instructions: buildInstructions({ now, callerPhone: null, callerIdMatch: [], facts: {}, urgency: null, urgencyReason: null, visitId: null, danger: null, account: null, callback: null, offered: [], prepared: null }) + "\nEach tool's name starts with sa_. When a tool returns say_exactly, say that word for word, then stop.", initial_message: GREETING, model: { id: "gpt-4.1", temperature: 0.4 }, tools, audio: { output: { voice_id: "db6b0ed5-d5d3-463d-ae85-518a07d3c2b4" } } });
  const caller = await agent("caller", { ...base, instructions: `You are a person calling a heating and cooling company. You are the CUSTOMER. Never act as the company. ${s.opener ? `Your first line: "${s.opener}" ` : ""}${s.who}\nTalk like a real caller: short and casual. Answer what's asked. When it's over, say bye and end the call.`, initial_message: null, model: { id: "gpt-5.4-mini" }, tools: [], audio: { output: { voice_id: "a5136bf9-224c-4d76-b823-52bd5efcffcc" } } });
  const open = async (a: string) => { const x = await api("POST", `/v1/agents/websocket/${a}/sessions`, {}); return { x, ws: new WebSocket(`${x.url}?cartesia_version=${V}&access_token=${encodeURIComponent(x.token)}`) }; };
  const A = await open(casey), B = await open(caller), buf = { A: Buffer.alloc(0), B: Buffer.alloc(0) }, ready = { A: false, B: false }, t0 = Date.now();
  const why = await new Promise<string>((done) => {
    const wire = (me: "A" | "B", ws: WebSocket, other: "A" | "B") => {
      ws.onopen = () => ws.send(JSON.stringify({ type: "session_create", audio: { input_format: "pcm_24000", output_delivery: "speaking_pace", continuous_input: true } }));
      ws.onclose = (e) => done(`${me === "A" ? "Casey" : "caller"} hung up (${e.reason || e.code})`);
      ws.onmessage = async (m) => {
        const e = JSON.parse(String(m.data));
        if (e.type === "session_ready") ready[me] = true;
        else if (e.type === "error") console.log("  ERROR", me, JSON.stringify(e).slice(0, 200));
        else if (e.type === "audio_output") buf[other] = Buffer.concat([buf[other], Buffer.from(e.audio, "base64")]);
        else if (e.type === "audio_output_clear") buf[other] = Buffer.alloc(0);
        else if (me === "A" && e.type === "turn_ended" && String(e.text ?? "").trim()) {
          const role = e.role === "user" ? "user" : "assistant"; messages.push({ role, content: String(e.text).trim() });
          console.log(`  ${((Date.now() - t0) / 1000).toFixed(0).padStart(3)}s ${role === "user" ? "caller" : "casey "}  ${String(e.text).trim().slice(0, 190)}`);
          const d = role === "user" && detectDanger(String(e.text), messages.filter((x) => x.role === "assistant").at(-1)?.content); if (d) { danger ??= d; console.log(`        (the live Casey's code would play the ${d} script here)`); }
        } else if (me === "A" && e.type === "client_tool_call") {
          toolCount++; line = ""; const name = String(e.tool_name).replace(/^sa_/, ""), t = makeFor()[name]; let result: any;
          try { const a = { ...Object.fromEntries(Object.keys((z.toJSONSchema(t.inputSchema) as any).properties ?? {}).map((k) => [k, null])), ...e.parameters }; result = await t.execute(a, {}); } catch (x: any) { result = { error: x.message }; }
          if (line) result = { ...result, note: undefined, say_exactly: line };
          console.log(`        tool ${name} -> ${JSON.stringify(result).slice(0, 170)}`);
          if (e.expects_response) ws.send(JSON.stringify({ type: "client_tool_result", tool_call_id: e.tool_call_id, result: JSON.stringify(result), is_error: !!result.error }));
        }
      };
    };
    wire("A", A.ws, "B"); wire("B", B.ws, "A");
    const pump = setInterval(() => { for (const [k, ws] of [["A", A.ws], ["B", B.ws]] as const) { if (!ready[k] || ws.readyState !== 1) continue; const f = Buffer.alloc(FRAME); buf[k].copy(f, 0, 0, FRAME); buf[k] = buf[k].subarray(Math.min(FRAME, buf[k].length)); ws.send(JSON.stringify({ type: "audio_input", audio: f.toString("base64") })); } if (Date.now() - t0 > 240_000) { clearInterval(pump); done("time limit"); } }, 40);
  });
  for (const ws of [A.ws, B.ws]) try { ws.close(1000); } catch {}
  const [v] = await sql`select name, street, zip, phone, urgency, issue_type from servicetitan.visits where call_id = ${callId}`;
  const al = await sql`select kind from dashboard.alerts where call_id = ${callId}`;
  console.log(`  RESULT ended: ${why}; tools used ${toolCount}; visit ${v ? JSON.stringify(v) : "none"}; alerts ${al.map((x) => x.kind).join(",") || "none"}; safety rule heard: ${danger ?? "none"}; Cartesia calls ${A.x.call_id}, ${B.x.call_id}`);
  await cleanup(callId);
}
(async () => { for (const id of process.argv.slice(2).filter((a) => !a.startsWith("--"))) { console.log(`\n== ${id}`); await play(id).catch((e) => console.log("  FAILED", e.message)); } process.exit(0); })();
