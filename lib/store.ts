/** Our own records: what the agent heard, decided, did and said. */
import { randomBytes } from "node:crypto";
import { sql } from "./db";

export type CallState = {
  danger?: "gas" | "carbon_monoxide" | "fire" | null;
  offered?: { id: string; label: string; borough: string; priority: boolean; turn?: number; named?: boolean }[];
  lookup?: { customerId: string | null; member: string; phone?: string | null; first?: string; last?: string; street?: string; access?: string | null; history?: import("./servicetitan").History } | null;
  lookupMisses?: number;
  callback?: string | null;
  prepared?: { turn: number; readBack: string; visit: Record<string, any> } | null;
  visitId?: string | null;
  /** Whether the address they gave belongs to a customer on file. Checked once per address. */
  address?: { key: string; street: string; onFile: boolean; real?: "yes" | "near" | "no" | null; suggest?: string; /** The real street address, once found or confirmed. It sticks, however the notes spell it later. */ verified?: string } | null;
  /** Whether a customer with the caller's name is on file in their ZIP. Checked once per name and ZIP. */
  maybe?: { key: string; known: boolean } | null;
  /** Turns in a row where the AI failed to answer. */
  failures?: number;
};
export type CallRow = { id: string; facts: Record<string, any>; state: CallState; urgency: string | null; urgency_reason: string | null; caller_id: string | null; ended_at: string | null };

export async function openCall(id: string, o: { source: string; callerId: string | null; version: string }): Promise<CallRow> {
  const rows = await sql`insert into dashboard.calls (id, agent_id, source, caller_id, version)
    values (${id}, 'summit-phone', ${o.source}, ${o.callerId}, ${o.version})
    on conflict (id) do update set version = excluded.version, caller_id = coalesce(dashboard.calls.caller_id, excluded.caller_id)
    returning id, facts, state, urgency, urgency_reason, caller_id, ended_at`;
  return rows[0] as CallRow;
}

export const patchState = (id: string, patch: CallState) =>
  sql`update dashboard.calls set state = state || ${JSON.stringify(patch)}::jsonb where id = ${id}`;

export const setOutcome = (id: string, outcome: string) => sql`update dashboard.calls set outcome = ${outcome} where id = ${id}`;

/** Urgency goes up freely. Once it's priority or danger, it never goes back down on its own. */
export async function raiseUrgency(id: string, urgency: string, reason: string) {
  const rank = { maintenance: 1, standard: 2, priority: 3, danger: 4 }[urgency] ?? 0;
  const rows = await sql`with cur as (select id, array_position(array['maintenance','standard','priority','danger'], urgency) as r from dashboard.calls where id = ${id})
    update dashboard.calls c set urgency = ${urgency}, urgency_reason = ${reason} from cur
    where c.id = cur.id and c.urgency is distinct from ${urgency} and (coalesce(cur.r, 0) < 3 or ${rank}::int > cur.r) returning c.id`;
  return rows.length > 0;
}

export const step = (callId: string, turn: number, kind: string, data: unknown, ms?: number) =>
  sql`insert into dashboard.call_steps (call_id, turn, kind, data, ms) values (${callId}, ${turn}, ${kind}, ${JSON.stringify(data)}::jsonb, ${ms ?? null})`
    .catch((e) => { console.error("step log failed", kind, e?.message); return []; });

/** One alert per emergency, however many times it's noticed. Details fill in as the caller gives them. */
export async function openAlert(callId: string, kind: "danger" | "priority", summary: string, better = false): Promise<{ id: string; isNew: boolean; waiting: boolean }> {
  const rows = await sql`insert into dashboard.alerts (id, call_id, kind, summary) values (${`AL-${randomBytes(3).toString("hex").toUpperCase()}`}, ${callId}, ${kind}, ${summary})
    on conflict (call_id, kind) do update set summary = case when ${better} then excluded.summary else alerts.summary end,
      -- Stood down by mistake (a misheard ZIP, say) and now it's an emergency again: it can ring again.
      status = case when alerts.status = 'cancelled' then 'new' else alerts.status end
    returning id, status, (xmax = 0) as is_new`;
  return { id: rows[0].id, isNew: rows[0].is_new, waiting: rows[0].status === "new" };
}

/** We found out we don't serve this caller. Stand down any alert that hasn't rung. */
export async function standDown(callId: string, outcome: string, reason: string) {
  // A booked visit stands. A stray word after booking can't undo it.
  const [booked] = await sql`select 1 from dashboard.calls where id = ${callId} and (state->>'visitId') is not null`;
  if (booked) return;
  await sql`update dashboard.alerts set status = 'cancelled' where call_id = ${callId} and kind = 'priority' and status = 'new'`;
  await sql`update dashboard.calls set outcome = ${outcome}, urgency = 'standard', urgency_reason = ${reason} where id = ${callId} and urgency is distinct from 'danger'`;
}
