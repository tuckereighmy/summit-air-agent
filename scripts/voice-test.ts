/**
 * A computer voice calls the LIVE agent through Cartesia. It checks what text
 * tests can't: what the agent hears, how it sounds, how long the wait is, and
 * talking over it. It doesn't check the phone line or a real person's voice.
 *   npx tsx scripts/voice-test.ts elder gas          (add --interrupt to talk over it)
 * Results count as tests: nothing rings, and bookings are removed afterward.
 */
import { config } from "dotenv";
config({ path: [".env.local", ".env.development.local"], quiet: true });
import { gateway, generateText } from "ai";
import { sql } from "../lib/db";
import { cleanup, S } from "./test-calls";

const KEY = process.env.CARTESIA_API_KEY!, VERSION = "2026-08-14", RATE = 24_000, CHUNK = (RATE * 2 * 40) / 1000;
const CALLER_VOICE = "a5136bf9-224c-4d76-b823-52bd5efcffcc";
if (!KEY) throw new Error("CARTESIA_API_KEY is needed");
const headers = { "X-API-Key": KEY, "Cartesia-Version": VERSION };

async function speak(text: string) {
  const r = await fetch("https://api.cartesia.ai/tts/bytes", { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ model_id: "sonic-3.5", transcript: text, voice: { mode: "id", id: CALLER_VOICE }, ...(/[áéíóúñ¿]|hola|gracias|calle/i.test(text) ? { language: "es" } : {}), output_format: { container: "raw", encoding: "pcm_s16le", sample_rate: RATE } }) });
  if (!r.ok) throw new Error(`voice ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}
function wav(pcm: Buffer) {
  const h = Buffer.alloc(44); h.write("RIFF", 0); h.writeUInt32LE(36 + pcm.length, 4); h.write("WAVEfmt ", 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(RATE, 24); h.writeUInt32LE(RATE * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write("data", 36); h.writeUInt32LE(pcm.length, 40); return Buffer.concat([h, pcm]);
}
/** Plays the agent's own audio back to a listener, to check how it really sounds. */
async function listen(pcm: Buffer) {
  const form = new FormData(); form.append("file", new Blob([new Uint8Array(wav(pcm))], { type: "audio/wav" }), "a.wav"); form.append("model", "ink-whisper"); form.append("language", "en");
  const r = await fetch("https://api.cartesia.ai/stt", { method: "POST", headers, body: form });
  return r.ok ? String(((await r.json()) as any).text ?? "").trim() : `(couldn't listen: ${r.status})`;
}

async function call(id: string, interrupt: boolean) {
  const s = S.find((x) => x.id === id); if (!s) throw new Error(`No caller named ${id}. Try: ${S.map((x) => x.id).join(", ")}`);
  const agent = process.env.TEST_AGENT ? { id: process.env.TEST_AGENT } : (await sql`select cartesia_agent_id as id from dashboard.agents where id = 'summit-phone'`)[0];
  const r = await fetch(`https://api.cartesia.ai/v1/agents/websocket/${agent.id}/sessions`, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ dynamic_variables: { channel: "voice_test" } }) });
  if (!r.ok) throw new Error(`session ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const session: any = await r.json(); const callId = `test-voice-${session.call_id}`;
  const lines: { who: "caller" | "casey"; text: string; heard?: string; wait?: number; audio?: Buffer[] }[] = [];
  const t0 = Date.now(); const at = () => `${((Date.now() - t0) / 1000).toFixed(1).padStart(5)}s`;
  let out = Buffer.alloc(0), talking = false, speechEnded = 0, audioNow: Buffer[] = [], lastAudio = 0, agentOpen = false, busy = false, turns = 0, done = false, cleared = 0, interrupted = false, closing = "";
  const waits: number[] = [];
  const ws = new WebSocket(`${session.url}?cartesia_version=${VERSION}&access_token=${encodeURIComponent(session.token)}`);

  await new Promise<void>((resolve) => {
    const stop = (why: string) => { if (done) return; done = true; closing = why; clearInterval(pump); clearInterval(watch); try { ws.close(1000, "done"); } catch {} setTimeout(resolve, 1500); };
    const pump = setInterval(() => {
      if (ws.readyState !== WebSocket.OPEN) return;
      const part = out.subarray(0, CHUNK); out = out.subarray(part.length);
      if (talking && out.length === 0) { talking = false; speechEnded = Date.now(); }
      const frame = Buffer.alloc(CHUNK); part.copy(frame); ws.send(JSON.stringify({ type: "audio_input", audio: frame.toString("base64") }));
    }, 40);
    const watch = setInterval(async () => {
      if (Date.now() - t0 > 240_000) return stop("time limit");
      // Talk over the agent once, a second into its third reply.
      if (interrupt && !interrupted && agentOpen && lines.filter((l) => l.who === "casey").length === 2 && audioNow.length > 12 && !busy) {
        interrupted = true; busy = true; const said = "Sorry, hold on, one sec. Okay, go ahead."; lines.push({ who: "caller", text: `${said}  (talking over)` }); out = Buffer.concat([out, await speak(said)]); talking = true; lastAudio = 0; busy = false; return;
      }
      if (busy || talking || agentOpen || out.length || !lastAudio || Date.now() - lastAudio < 1000) return;
      busy = true;
      let said = turns === 0 && s.opener ? s.opener : "";
      if (!said) said = (await generateText({ model: gateway("openai/gpt-5.4-mini"), maxOutputTokens: 120, instructions: `You're on the phone with an HVAC company. ${s.who}\nTalk like a real caller: short, casual. If asked a question, answer it. Never hang up right after "Is that all right?". Only when the call is clearly over and nothing is being asked, reply with exactly [HANGUP].`, prompt: `${lines.map((l) => `${l.who === "caller" ? "You" : "Agent"}: ${l.text}`).join("\n")}\nYou:` })).text.trim().replace(/^You:\s*/i, "");
      if (said.includes("[HANGUP]") || turns >= 22) return stop("caller hung up");
      turns++; lines.push({ who: "caller", text: said }); console.log(`${at()}  caller  ${said}`);
      out = Buffer.concat([out, await speak(said)]); talking = true; lastAudio = 0; audioNow = []; busy = false;
    }, 100);
    ws.onopen = () => ws.send(JSON.stringify({ type: "session_create", audio: { input_format: `pcm_${RATE}`, output_delivery: "speaking_pace", continuous_input: true } }));
    ws.onmessage = (m) => {
      const e = JSON.parse(String(m.data));
      if (e.type === "audio_output") {
        if (speechEnded) { const w = Date.now() - speechEnded; speechEnded = 0; waits.push(w); console.log(`${at()}          (wait ${(w / 1000).toFixed(2)}s)`); }
        audioNow.push(Buffer.from(e.audio, "base64")); lastAudio = Date.now();
      } else if (e.type === "audio_output_clear") cleared++;
      else if (e.type === "turn_started" && e.role === "assistant") { agentOpen = true; audioNow = []; }
      else if (e.type === "turn_ended" && e.role === "assistant") { agentOpen = false; lastAudio = lastAudio || Date.now(); const text = String(e.text ?? "").trim(); if (text) { lines.push({ who: "casey", text: e.interrupted ? `${text}  [cut off]` : text, audio: audioNow }); console.log(`${at()}  casey   ${text}${e.interrupted ? "  [cut off]" : ""}`); } }
      else if (e.type === "turn_ended") { const c = lines.findLast((l) => l.who === "caller"); if (c) c.heard = `${c.heard ? `${c.heard} ` : ""}${e.text}`; console.log(`${at()}  heard   ${e.text}`); }
      else if (e.type === "error") console.log(`${at()}  ERROR   ${JSON.stringify(e).slice(0, 200)}`);
    };
    ws.onclose = (e) => stop(`closed: ${e.reason || e.code}`);
  });

  await new Promise((r2) => setTimeout(r2, 2500));
  const [row] = await sql`select * from dashboard.calls where id = ${callId}`;
  const [visit] = await sql`select * from servicetitan.visits where call_id = ${callId}`;
  const alerts = await sql`select kind, status, summary from dashboard.alerts where call_id = ${callId}`;
  const errs = await sql`select kind, data from dashboard.call_steps where call_id = ${callId} and (kind in ('error','interrupted') or data ? 'failed')`;
  const sorted = [...waits].sort((a, b) => a - b);
  console.log(`\n[${id}] ended: ${closing}\n  waits (caller stops talking to first sound): middle ${((sorted[Math.floor(sorted.length / 2)] ?? 0) / 1000).toFixed(2)}s, longest ${((sorted.at(-1) ?? 0) / 1000).toFixed(2)}s, over ${sorted.length} replies`);
  console.log(`  saved: urgency=${row?.urgency} outcome=${row?.outcome} visit=${visit ? `${visit.name}, ${visit.street}${visit.unit ? " " + visit.unit : ""}, ${visit.zip}, ${visit.phone}, ${visit.issue_type}, ${visit.member_status}` : "none"}`);
  console.log(`  alerts: ${JSON.stringify(alerts)}\n  talked over: ${interrupted ? (lines.some((l) => /\[cut off\]/.test(l.text)) ? "yes, and the agent stopped" : "yes, but the agent kept going") : "not tried"}\n  errors: ${JSON.stringify(errs).slice(0, 400)}`);
  await cleanup(callId);
  // How did numbers really sound?
  for (const l of lines.filter((x) => x.who === "casey" && /\b(zero|one|two|three|four|five|six|seven|eight|nine)( (zero|one|two|three|four|five|six|seven|eight|nine)){2,}|nine one one|between/i.test(x.text) && x.audio?.length).slice(0, 4)) console.log(`  SAID    ${l.text.slice(0, 200)}\n  SOUNDED ${(await listen(Buffer.concat(l.audio!))).slice(0, 220)}`);
}

(async () => {
  const ids = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  for (const id of ids.length ? ids : ["elder"]) { console.log(`\n======== ${id}`); await call(id, process.argv.includes("--interrupt")).catch((e) => console.log("FAILED", e.message)); }
  process.exit(0);
})();
