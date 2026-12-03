/**
 * Creates or updates the Cartesia phone agent and points the number at it.
 * Cartesia only handles the phone, hearing and speaking. Our code is the model.
 *   npx tsx scripts/connect-phone.ts "what changed"
 */
import { config } from "dotenv";
config({ path: [".env.local", ".env.development.local"], quiet: true });
import { BACKUP_INSTRUCTIONS, GREETING } from "../lib/prompt";
import { sql } from "../lib/db";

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

async function main() {
  const agentConfig = {
    instructions: BACKUP_INSTRUCTIONS, // only used if our code is down
    initial_message: GREETING,
    timezone: "America/New_York",
    model: {
      id: "custom_llm",
      custom_llm: { url: `${BASE}/api/brain/v1`, model_id: "summit-air", send_call_context: true, authentication: { mode: "bearer", token: { type: "secret", secret_value: TOKEN, secret_description: "Summit Air brain token" } } },
      fallback_strategy: { type: "explicit", ids: ["gpt-5.4-mini"] },
    },
    // Off on purpose: it would run our tools before the caller finished talking.
    speculative_generation: false,
    language: { primary: "en" },
    audio: { input: { noise_suppression: "auto", keyterms: ["Summit Air", "boiler", "furnace", "heat pump", "thermostat", "mini split", "Steinway", "Flatbush", "Astoria", "Washington Heights"] }, output: { voice_id: VOICE, speed: 1.0 } },
    turn: { inactivity_end_call_secs: 60, inactivity_check_in_secs: 10 },
    system_tools: { end_call: {} },
  };
  const agents = await api("GET", "/v1/agents?limit=100");
  let id = agents.data.find((a: any) => a.name === NAME)?.id as string | undefined;
  if (id) { await api("PATCH", `/v1/agents/${id}`, { config: agentConfig }); console.log("updated", id); }
  else { id = (await api("POST", "/v1/agents", { name: NAME, description: "Case study for a fictional HVAC company.", config: agentConfig })).id; console.log("created", id); }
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
