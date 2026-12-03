/**
 * The only door to Summit Air's schedule. Today it talks to a SIMULATED
 * ServiceTitan in Neon. To connect the real one, rewrite this file only.
 */
import { randomBytes } from "node:crypto";
import { sql } from "./db";
import { phoneDigits } from "./rules";

export type MemberStatus = "active" | "expired" | "not_member" | "unverified";
export type CustomerMatch = {
  customerId: string; firstName: string; lastName: string; street: string; unit: string | null;
  borough: string; zip: string; phone: string; member: MemberStatus; plan: string | null; accessNotes: string | null;
};

const toMatch = (r: Record<string, any>): CustomerMatch => ({
  customerId: r.id, firstName: r.first_name, lastName: r.last_name, street: r.street, unit: r.unit,
  borough: r.borough, zip: r.zip, phone: r.phone, plan: r.plan, accessNotes: r.access_notes ?? null,
  member: r.expires_on == null ? "not_member" : r.active ? "active" : "expired",
});

export async function findByPhone(phone?: string | null): Promise<CustomerMatch[]> {
  const d = phoneDigits(phone);
  if (!d) return [];
  return (await sql`select c.*, m.plan, m.expires_on, (m.expires_on >= current_date) as active
    from servicetitan.customers c left join servicetitan.memberships m on m.customer_id = c.id where c.phone = ${d}`).map(toMatch);
}

export async function findByName(first: string, last: string, zip: string): Promise<CustomerMatch[]> {
  return (await sql`select c.*, m.plan, m.expires_on, (m.expires_on >= current_date) as active
    from servicetitan.customers c left join servicetitan.memberships m on m.customer_id = c.id
    where lower(c.last_name) = lower(${last}) and c.zip = ${zip} and (lower(c.first_name) = lower(${first}) or ${first} = '')`).map(toMatch);
}

export const streetKey = (t: string) => t.toLowerCase().replace(/\bavenue\b/g, "ave").replace(/\bstreet\b/g, "st").replace(/\bboulevard\b/g, "blvd").replace(/\broad\b/g, "rd").replace(/\bplace\b/g, "pl").replace(/\b(apt|apartment|unit)\b.*$/, "").replace(/(\d)(st|nd|rd|th)\b/g, "$1").replace(/[^a-z0-9]/g, "");
export const unitKey = (t?: string | null) => (t ?? "").toLowerCase().replace(/\b(apt|apartment|unit)\b/g, "").replace(/[^a-z0-9]/g, "");

/** ZIP is optional. Callers always check the name as well. */
export async function findByAddress(street: string, unit: string | null, zip: string | null): Promise<CustomerMatch[]> {
  const z = (zip ?? "").replace(/\D/g, ""), number = street.trim().split(/\s+/)[0] ?? "";
  if (!/\d/.test(number)) return [];
  const rows = (await sql`select c.*, m.plan, m.expires_on, (m.expires_on >= current_date) as active
    from servicetitan.customers c left join servicetitan.memberships m on m.customer_id = c.id
    where (${z} = '' or c.zip = ${z}) and c.street ilike ${`${number}%`}`).map(toMatch);
  return rows.filter((c) => streetKey(c.street) === streetKey(street) && (!c.unit || !unit || unitKey(c.unit) === unitKey(unit)));
}

export type History = { last: { when: string; daysAgo: number; work: string; system: string | null; technician: string | null } | null; upcoming: { id: string; label: string; issue: string } | null };

/** What we did before, and what's already booked. Only ever used after the caller is matched. */
export async function history(customerId: string, callId: string): Promise<History> {
  const [past, next] = await Promise.all([
    sql`select *, (current_date - visited_on) as days from servicetitan.past_visits where customer_id = ${customerId} order by visited_on desc limit 1`,
    sql`select v.id, v.issue, s.starts_at, s.ends_at from servicetitan.visits v join servicetitan.time_slots s on s.id = v.slot_id
      where v.customer_id = ${customerId} and v.call_id <> ${callId} and s.ends_at > now() and (v.call_id like 'test-%') = (${callId} like 'test-%')
        -- Practice callers share names, so they only see visits from their own scenario.
        and (${callId} not like 'test-%' or split_part(v.call_id, '-', 2) = 'upcoming' and ${callId} like 'test-upcoming%') order by s.starts_at limit 1`,
  ]);
  return {
    last: past[0] ? { when: new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "long", year: "numeric" }).format(new Date(past[0].visited_on)), daysAgo: Number(past[0].days), work: past[0].work, system: past[0].system, technician: past[0].technician } : null,
    upcoming: next[0] ? { id: next[0].id, label: slotLabel(new Date(next[0].starts_at), new Date(next[0].ends_at)), issue: next[0].issue } : null,
  };
}

export type Slot = { id: string; label: string; startsAt: string };

const DAY = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "long", month: "long", day: "numeric" });
const HOUR = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric" });
const YMD = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" });

export function slotLabel(start: Date, end: Date, now = new Date()) {
  const days = Math.round((Date.parse(YMD.format(start)) - Date.parse(YMD.format(now))) / 86_400_000);
  const day = DAY.format(start);
  const clock = (d: Date) => ({ "12 AM": "midnight", "12 PM": "noon" })[HOUR.format(d).replace(/\s/g, " ")] ?? HOUR.format(d);
  const hours = `between ${clock(start)} and ${clock(end)}`;
  // After midnight, "tonight" and "tomorrow" both sound right and mean different things. Say both.
  const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" }).format(start));
  if (hour < 6) return `${days === 1 ? "overnight tonight" : days === 0 ? "today before dawn" : "overnight"}, early ${day.split(",")[0]} morning, ${hours}`;
  const prefix = days === 0 ? `today, ${day}` : days === 1 ? `tomorrow, ${day}` : day;
  return `${prefix}, ${hours}`;
}

export type PartOfDay = "any" | "morning" | "afternoon" | "evening";
const HOURS: Record<PartOfDay, [number, number]> = { any: [0, 24], morning: [5, 12], afternoon: [12, 17], evening: [17, 22] };

export async function openSlots(opts: { borough: string; priority: boolean; test?: boolean; after?: Date; limit?: number; part?: PartOfDay; hour?: number | null }): Promise<Slot[]> {
  const earliest = new Date(Math.max(Date.now() + 45 * 60_000, opts.after?.getTime() ?? 0)).toISOString();
  // Visits start on even hours, so "seven" looks at the six o'clock visit.
  const h = opts.hour == null ? null : Math.floor(opts.hour / 2) * 2;
  const [from, to] = h === null ? HOURS[opts.part ?? "any"] : [h, h + 1];
  const rows = await sql`select distinct on (s.starts_at) s.id, s.starts_at, s.ends_at
    from servicetitan.time_slots s join servicetitan.technicians t on t.id = s.technician_id
    where s.status = 'open' and s.starts_at >= ${earliest} and ${opts.borough} = any(t.boroughs) and (left(t.id, 1) = 'x') = ${!!opts.test}
      and (${opts.priority} or s.priority_only = false)
      and extract(hour from s.starts_at at time zone 'America/New_York') >= ${from}::int and extract(hour from s.starts_at at time zone 'America/New_York') < ${to}::int
    order by s.starts_at, s.priority_only, random() limit ${opts.limit ?? 3}`;
  return rows.map((r) => ({ id: r.id, label: slotLabel(new Date(r.starts_at), new Date(r.ends_at)), startsAt: new Date(r.starts_at).toISOString() }));
}

export type VisitInput = {
  callId: string; slotId: string; customerId: string | null; name: string; phone: string; street: string; unit: string | null;
  borough: string; zip: string; issueType: string; issue: string; systemType: string | null; accessNotes: string | null; started: string | null;
  occupants: string | null; memberStatus: MemberStatus; urgency: string;
};

/**
 * Takes the time and saves the visit in one statement, so there is never a
 * visit without a time or a taken time without a visit.
 */
export async function bookVisit(v: VisitInput): Promise<{ ok: true; id: string; repeat?: boolean } | { ok: false; reason: "slot_taken" }> {
  const existing = await sql`select id from servicetitan.visits where call_id = ${v.callId}`;
  if (existing[0]) return { ok: true, id: existing[0].id, repeat: true };
  const id = `SA-${randomBytes(2).toString("hex").toUpperCase()}`;
  try {
    const rows = await sql`with slot as (
        update servicetitan.time_slots set status = 'booked' where id = (
          -- The same time with any free technician for that borough, preferring the one offered.
          select s.id from servicetitan.time_slots want
            join servicetitan.time_slots s on s.starts_at = want.starts_at and s.priority_only = want.priority_only
            join servicetitan.technicians t on t.id = s.technician_id
          where want.id = ${v.slotId} and s.status = 'open' and ${v.borough} = any(t.boroughs)
            and (left(t.id, 1) = 'x') = (left(want.technician_id, 1) = 'x')
          order by (s.id = want.id) desc, s.id limit 1 for update of s skip locked) and status = 'open' returning id)
      insert into servicetitan.visits (id, call_id, slot_id, customer_id, name, phone, street, unit, borough, zip, property_type,
        issue_type, issue, system_type, access_notes, occupants, member_status, urgency, started)
      select ${id}, ${v.callId}, slot.id, ${v.customerId}, ${v.name}, ${v.phone}, ${v.street}, ${v.unit}, ${v.borough}, ${v.zip}, 'residential',
        ${v.issueType}, ${v.issue}, ${v.systemType}, ${v.accessNotes}, ${v.occupants}, ${v.memberStatus}, ${v.urgency}, ${v.started} from slot returning id`;
    if (rows[0]) return { ok: true, id };
    // A second copy of the same request may have booked it a moment ago. That's a yes, not a conflict.
    const mine = await sql`select id from servicetitan.visits where call_id = ${v.callId}`;
    return mine[0] ? { ok: true, id: mine[0].id, repeat: true } : { ok: false, reason: "slot_taken" };
  } catch (error) {
    // Two copies of the same request at once: the other one won.
    const again = await sql`select id from servicetitan.visits where call_id = ${v.callId}`;
    if (again[0]) return { ok: true, id: again[0].id, repeat: true };
    throw error;
  }
}

export async function createCallback(c: { callId: string; reason: string; name: string | null; phone: string | null; summary: string }) {
  const id = `CB-${randomBytes(2).toString("hex").toUpperCase()}`;
  const rows = await sql`insert into servicetitan.callbacks (id, call_id, reason, name, phone, summary)
    values (${id}, ${c.callId}, ${c.reason}, ${c.name}, ${c.phone}, ${c.summary})
    on conflict (call_id, reason) do update set name = coalesce(excluded.name, callbacks.name),
      phone = coalesce(excluded.phone, callbacks.phone), summary = excluded.summary returning id`;
  return rows[0].id as string;
}
