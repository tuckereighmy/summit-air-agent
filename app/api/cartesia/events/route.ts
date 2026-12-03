/** Cartesia tells us when a call ends, so the dashboard can show it as finished. */
import { webhookSecret } from "@/lib/webhook";
import { after } from "next/server";
import { alertCallEnded, callerHungUp } from "@/lib/alerts";
import { sql } from "@/lib/db";

export const maxDuration = 120;

export async function POST(request: Request) {
  if (!process.env.BRAIN_TOKEN || request.headers.get("x-webhook-secret") !== webhookSecret()) return new Response("no", { status: 401 });
  const e: any = await request.json().catch(() => null);
  if (!e?.call_id) return new Response("ok");
  if (e.type === "call_completed" || e.type === "call_failed") {
    after(async () => { await callerHungUp(e.call_id); await alertCallEnded(e.call_id); });
    // "outcome" stays as the agent set it. A call with none ended without a result.
    await sql`update dashboard.calls set ended_at = now(), end_reason = ${e.call?.end_reason ?? e.end_reason ?? e.type}, outcome = coalesce(outcome, 'no_result') where id = ${e.call_id}`;
  }
  return new Response("ok");
}
