/** Calls the on-call person about an emergency. Off until a number is set. */
import { sql } from "./db";
import { phoneDigits } from "./rules";

const FROM_NUMBER_ID = "ap_EUsrbjHJTkCKEseyPXjffE";
// Limits are per caller first, so one prankster can't use up the rings a real emergency needs.
const MAX_TRIES = 2, MAX_PER_CALLER = 10, MAX_PER_DAY = 60, WAIT_BEFORE_RETRY_MS = 45_000;

export async function fireAlert(alertId: string, source: string) {
  const to = phoneDigits(process.env.ON_CALL_PHONE);
  // Practice and replay calls must never ring a real phone.
  if (process.env.ALERT_CALLS !== "on" || !to || !process.env.CARTESIA_API_KEY || (source !== "phone" && source !== "web")) {
    await sql`update dashboard.alerts set status = 'off' where id = ${alertId}`;
    return;
  }
  const [used] = await sql`select coalesce(sum(l.attempts), 0)::int as total,
      coalesce(sum(l.attempts) filter (where coalesce(c.caller_id, 'hidden') = (select coalesce(c2.caller_id, 'hidden') from dashboard.alerts l2 join dashboard.calls c2 on c2.id = l2.call_id where l2.id = ${alertId})), 0)::int as mine
    from dashboard.alerts l join dashboard.calls c on c.id = l.call_id where l.created_at > now() - interval '24 hours'`;
  if (used.total >= MAX_PER_DAY || used.mine >= MAX_PER_CALLER) { await sql`update dashboard.alerts set status = 'capped' where id = ${alertId} and status <> 'accepted'`; return; }

  // Claim this try first, so two requests can't both dial.
  const [alert] = await sql`update dashboard.alerts set status = 'calling', attempts = attempts + 1
    where id = ${alertId} and status in ('new','no_answer','failed') and attempts < ${MAX_TRIES} returning summary`;
  const [agent] = await sql`select cartesia_agent_id as id from dashboard.agents where id = 'summit-alert'`;
  if (!alert) return;
  try {
    const r = await fetch("https://api.cartesia.ai/agents/calls", {
      method: "POST", signal: AbortSignal.timeout(8000),
      headers: { "X-API-Key": process.env.CARTESIA_API_KEY, "Cartesia-Version": "2026-08-14", "Content-Type": "application/json" },
      body: JSON.stringify({ from_number_id: FROM_NUMBER_ID, agent_id: agent.id, ringing_timeout_seconds: 25, outbound_calls: [{ to_number: `+1${to}`, dynamic_variables: { summary: alert.summary, alert_id: alertId } }] }),
    });
    const result: any = await r.json();
    const id = result?.calls?.[0]?.agent_call_id;
    if (!id) throw new Error(JSON.stringify(result).slice(0, 200));
    await sql`update dashboard.alerts set cartesia_call_id = ${id} where id = ${alertId}`;
  } catch (e: any) {
    console.error("alert call failed", e?.message);
    await sql`update dashboard.alerts set status = 'failed' where id = ${alertId}`;
  }
}

export const acceptAlert = (id: string) => sql`update dashboard.alerts set status = 'accepted', accepted_at = now() where id = ${id} and status <> 'accepted' returning id`;

/** The call ended before we got an address. Ring anyway, with what we have. */
export async function callerHungUp(callId: string) {
  const rows = await sql`select l.id, c.source from dashboard.alerts l join dashboard.calls c on c.id = l.call_id where l.call_id = ${callId} and l.status in ('new','failed')
    and not (l.kind = 'priority' and exists (select 1 from dashboard.alerts d where d.call_id = l.call_id and d.kind = 'danger'))`;
  for (const r of rows) await fireAlert(r.id, r.source);
}

export const declineAlert = (id: string) => sql`update dashboard.alerts set status = 'declined' where id = ${id} and status = 'calling'`;

/** Answered isn't accepted. If nobody said "accept", try once more. */
export async function alertCallEnded(cartesiaCallId: string) {
  const [a] = await sql`update dashboard.alerts set status = 'no_answer' where cartesia_call_id = ${cartesiaCallId} and status = 'calling' returning id, attempts`;
  if (!a || a.attempts >= MAX_TRIES) return;
  await new Promise((r) => setTimeout(r, WAIT_BEFORE_RETRY_MS));
  await fireAlert(a.id, "phone");
}
