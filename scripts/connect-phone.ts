/**
 * Creates or updates the Cartesia phone agent and points the number at it.
 * Cartesia only handles the phone, hearing and speaking. Our code is the model.
 *   npx tsx scripts/connect-phone.ts "what changed"
 */
import { config } from "dotenv";
config({ path: [".env.local", ".env.development.local"], quiet: true });
import { BACKUP_INSTRUCTIONS, GREETING } from "../lib/prompt";
import { sql } from "../lib/db";
import { webhookSecret } from "../lib/webhook";

const KEY = process.env.CARTESIA_API_KEY, TOKEN = process.env.BRAIN_TOKEN;
const BASE = process.env.PUBLIC_URL ?? "https://summit-air-agent.vercel.app";
const NAME = "Summit Air inbound (case study)", NUMBER = "+13092375967";
const VOICE = "db6b0ed5-d5d3-463d-ae85-518a07d3c2b4"; // Skylar
if (!KEY || !TOKEN) throw new Error("CARTESIA_API_KEY and BRAIN_TOKEN are needed");

async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(`https://api.cartesia.ai${path}`, { method, headers: { "X-API-Key": KEY!, "Cartesia-Version": "2026-08-14", "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${path} ${r.status}: ${text.slice(0, 400)}`);
  return text ? JSON.parse(text) : ({} as T);
}

const brain = (path: string) => ({ id: "custom_llm", custom_llm: { url: `${BASE}${path}`, model_id: "summit-air", send_call_context: true, authentication: { mode: "bearer", token: { type: "secret", secret_value: TOKEN, secret_description: "Summit Air brain token" } } } });

async function upsert(name: string, config: object) {
  const found = (await api("GET", "/v1/agents?limit=100")).data.find((a: any) => a.name === name)?.id as string | undefined;
  if (found) { await api("PATCH", `/v1/agents/${found}`, { config }); return found; }
  return (await api("POST", "/v1/agents", { name, description: "Case study for a fictional HVAC company.", config })).id as string;
}

async function main() {
  const hooks = await api("GET", "/agents/webhooks");
  const url = `${BASE}/api/cartesia/events`;
  let hook = (hooks.data ?? []).find((h: any) => h.url === url)?.id as string | undefined;
  hook ??= (await api("POST", "/agents/webhooks", { display_name: "Summit Air call log", url, secret: webhookSecret() })).id;
  const alertId = await upsert("Summit Air on-call alert (case study)", {
    instructions: "Our alert system is down. Say: there is a Summit Air emergency, please check the call log. Then end the call.",
    initial_message: "Summit Air emergency. {{summary}} Say accept to take it, or say repeat.",
    timezone: "America/New_York", model: brain("/api/alert/v1"), speculative_generation: false, language: { primary: "en" },
    audio: { output: { voice_id: VOICE, speed: 1.0 } }, turn: { inactivity_end_call_secs: 20, inactivity_check_in_secs: 8 },
    system_tools: { end_call: {} }, event_webhook_id: hook,
  });
  await sql`insert into dashboard.agents (id, account_id, name, cartesia_agent_id, model) values ('summit-alert','summit-air','On-call alert caller',${alertId},'plain code') on conflict (id) do update set cartesia_agent_id = excluded.cartesia_agent_id`;
  console.log("alert agent", alertId, "webhook", hook);
  const agentConfig = {
    instructions: BACKUP_INSTRUCTIONS, // only used if our code is down
    initial_message: GREETING,
    timezone: "America/New_York",
    model: { ...brain("/api/brain/v1"), fallback_strategy: { type: "explicit", ids: ["gpt-5.4-mini"] } },
    event_webhook_id: hook,
    // Off on purpose: it would run our tools before the caller finished talking.
    speculative_generation: false,
    language: { primary: "en", ...(process.env.SPANISH === "off" ? {} : { additional: ["es"] }) },
    audio: { input: { noise_suppression: "auto", keyterms: [...(process.env.CALLER_NAMES ?? "").split(",").map((n) => n.trim()).filter(Boolean), "Summit Air", "boiler", "furnace", "heat pump", "thermostat", "mini split", "Steinway", "Flatbush", "Astoria", "Joralemon", "Schermerhorn", "Kosciuszko", "Remsen", "Pineapple", "Cranberry", "Macon", "Houston", "Amsterdam", "Nostrand", "Utopia", "Francis Lewis", "Rockaway"] }, output: { voice_id: VOICE, speed: 1.0 } },
    turn: { inactivity_end_call_secs: 75, inactivity_check_in_secs: 14 },
    system_tools: { end_call: {} },
  };
  if (process.argv.includes("--test-agent")) { console.log("test agent", await upsert("Summit Air voice test (case study)", { ...agentConfig, event_webhook_id: null })); return; }
  const id = await upsert(NAME, agentConfig);
  console.log("phone agent", id);
  const numbers = await api("GET", "/agents/phone-numbers");
  const n = numbers.data.find((x: any) => x.number === NUMBER);
  if (!n) throw new Error(`${NUMBER} isn't on this account`);
  // Refuse to take the number from another agent unless told which one it is replacing.
  if (n.agent && n.agent.id !== id && process.env.REPLACE_AGENT !== n.agent.id) throw new Error(`That number belongs to ${n.agent.name} (${n.agent.id}). Set REPLACE_AGENT to replace it.`);
  await api("PATCH", `/agents/phone-numbers/${n.id}`, { agent_id: id });
  await sql`update dashboard.agents set cartesia_agent_id = ${id}, phone = ${NUMBER} where id = 'summit-phone'`;
  const check = await api("GET", "/agents/phone-numbers");
  console.log("number", NUMBER, "→", JSON.stringify(check.data.find((x: any) => x.number === NUMBER)?.agent));
}
main().catch((e) => { console.error(e.message); process.exit(1); });
