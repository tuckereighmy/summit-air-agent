import { Refresh } from "@/components/refresh";
import { Card, Empty, phone, Pill, Shell, Urgency } from "@/components/ui";
import { sql } from "@/lib/db";
import { slotLabel } from "@/lib/servicetitan";

export const dynamic = "force-dynamic";
const MEMBER: Record<string, [string, string]> = { active: ["Member", "green"], expired: ["Membership lapsed", "amber"], unverified: ["Says member, check", "amber"], not_member: ["Not a member", "gray"] };

export default async function Schedule() {
  const visits = await sql`select v.*, s.starts_at, s.ends_at, t.name as tech from servicetitan.visits v join servicetitan.time_slots s on s.id = v.slot_id join servicetitan.technicians t on t.id = s.technician_id
    where v.call_id not like 'test-%' and s.ends_at > now() - interval '12 hours' order by (v.urgency = 'priority') desc, s.starts_at limit 50`;
  const callbacks = await sql`select * from servicetitan.callbacks where call_id not like 'test-%' and status = 'open' order by created_at desc limit 20`;
  return (
    <Shell title="Summit Air schedule" sub="Simulated ServiceTitan. Visits appear here as soon as the agent books them.">
      <Refresh />
      <Card title="Upcoming visits" aside={<span className="text-sm text-muted">{visits.length}</span>}>
        {visits.length === 0 && <Empty>No visits yet. Call the agent to book one.</Empty>}
        <ul className="divide-y divide-line">{visits.map((v) => (
          <li className="py-3" key={v.id}>
            <div className="flex flex-wrap items-center gap-2"><span className="font-medium">{slotLabel(new Date(v.starts_at), new Date(v.ends_at))}</span><Urgency value={v.urgency} /><Pill tone={MEMBER[v.member_status]?.[1]}>{MEMBER[v.member_status]?.[0] ?? v.member_status}</Pill></div>
            <p className="mt-1">{v.name}, {v.street}{v.unit ? `, unit ${v.unit}` : ""}, {v.borough} {v.zip}</p>
            <p className="mt-1 text-sm text-body">{v.issue}. Started: {v.started ?? "not given"}. System: {v.system_type}. Getting in: {v.access_notes}.{v.occupants ? ` At home: ${v.occupants}.` : ""}</p>
            <p className="mt-1 text-sm text-muted">{phone(v.phone)} · {v.tech} · {v.id}</p>
          </li>))}</ul>
      </Card>
      <Card title="People to call back">
        {callbacks.length === 0 && <Empty>Nobody is waiting.</Empty>}
        <ul className="divide-y divide-line">{callbacks.map((c) => <li className="py-3" key={c.id}><p className="font-medium">{c.name ?? "No name given"} · {phone(c.phone)} <Pill>{c.reason.replaceAll("_", " ")}</Pill></p><p className="mt-1 text-sm text-body">{c.summary}</p></li>)}</ul>
      </Card>
    </Shell>
  );
}
