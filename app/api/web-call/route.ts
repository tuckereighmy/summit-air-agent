/** Starts a browser call. Behind the dashboard password. The Cartesia key never leaves the server. */
import { sql } from "@/lib/db";

export async function POST(request: Request) {
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return Response.json({ error: "Not allowed" }, { status: 403 });
  const key = process.env.CARTESIA_API_KEY;
  if (!key) return Response.json({ error: "CARTESIA_API_KEY isn't set on this server yet." }, { status: 503 });
  const [recent] = await sql`select count(*)::int as n from dashboard.calls where source = 'web' and started_at > now() - interval '1 hour'`;
  if (recent.n >= 40) return Response.json({ error: "Too many browser calls this hour." }, { status: 429 });
  const [agent] = await sql`select cartesia_agent_id as id from dashboard.agents where id = 'summit-phone'`;
  const r = await fetch(`https://api.cartesia.ai/v1/agents/websocket/${agent.id}/sessions`, {
    method: "POST", headers: { "X-API-Key": key, "Cartesia-Version": "2026-08-14", "Content-Type": "application/json" },
    body: JSON.stringify({ dynamic_variables: { channel: "web" } }),
  });
  if (!r.ok) { console.error("web call", r.status, (await r.text()).slice(0, 200)); return Response.json({ error: "Cartesia couldn't start the call." }, { status: 502 }); }
  const s: any = await r.json();
  return Response.json({ url: s.url, token: s.token, callId: s.call_id }, { headers: { "Cache-Control": "no-store" } });
}
