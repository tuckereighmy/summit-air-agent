import Link from "next/link";
import { Refresh } from "@/components/refresh";
import { Card, Empty, Outcome, phone, Pill, Shell, Urgency, when } from "@/components/ui";
import { sql } from "@/lib/db";

export const dynamic = "force-dynamic";
const ALERT: Record<string, [string, string]> = { new: ["Flagged, waiting for address", "red"], off: ["Alert calls are off", "gray"], calling: ["Calling on-call", "amber"], accepted: ["Accepted", "green"], no_answer: ["No answer", "red"], failed: ["Call failed", "red"] };

export default async function Account({ searchParams }: { searchParams: Promise<{ source?: string }> }) {
  const source = (await searchParams).source === "test" ? "test" : "phone";
  const [agent] = await sql`select * from dashboard.agents where id = 'summit-phone'`;
  const calls = await sql`select c.*, (select count(*)::int from dashboard.call_steps s where s.call_id = c.id and (s.kind = 'error' or s.data ? 'failed')) as errors,
    (select max(s.created_at) from dashboard.call_steps s where s.call_id = c.id) as last_step from dashboard.calls c where (source = 'test') = (${source} = 'test') order by started_at desc limit 40`;
  const alerts = await sql`select l.*, c.caller_id, c.facts from dashboard.alerts l join dashboard.calls c on c.id = l.call_id where (c.source = 'test') = (${source} = 'test') order by l.created_at desc limit 15`;
  const [speed] = await sql`select percentile_cont(0.5) within group (order by (data->>'firstWords')::int)::int as mid, max((data->>'firstWords')::int) as worst, count(*)::int as n
    from dashboard.call_steps s join dashboard.calls c on c.id = s.call_id where s.kind = 'timing' and (data->>'firstWords')::int > 0 and (c.source = 'test') = (${source} = 'test')`;
  const [err] = await sql`select s.data, s.created_at, s.call_id from dashboard.call_steps s join dashboard.calls c on c.id = s.call_id where s.kind = 'error' and (c.source = 'test') = (${source} = 'test') order by s.id desc limit 1`;
  const alertsOn = process.env.ALERT_CALLS === "on" && !!process.env.ON_CALL_PHONE;
  return (
    <Shell crumbs={[["Accounts", "/ops"]]} title="Summit Air" sub={<>Inbound phone agent · {phone(agent?.phone)} · {agent?.model} · <Link className="underline" href="/ops/how">How it works</Link> · <Link className="underline" href="/schedule">Their schedule</Link></>}>
      <Refresh />
      <Card title="Emergencies">
        {alerts.length === 0 && <Empty>None.</Empty>}
        <ul className="divide-y divide-zinc-100">{alerts.map((a) => <li className="flex flex-wrap items-center justify-between gap-2 py-3" key={a.id}><Link className="hover:underline" href={`/ops/calls/${a.call_id}`}><Urgency value={a.kind} /> <span className="ml-1">{a.summary}</span> <span className="text-sm text-zinc-500">{when(a.created_at)}</span></Link><Pill tone={ALERT[a.status]?.[1]}>{ALERT[a.status]?.[0]}{a.attempts ? ` · ${a.attempts} tries` : ""}</Pill></li>)}</ul>
      </Card>
      <Card title="Agent health">
        <dl className="grid gap-3 text-sm sm:grid-cols-4">
          <div><dt className="text-zinc-500">Our code, middle reply</dt><dd className="font-medium">{speed?.mid ? `${(speed.mid / 1000).toFixed(2)}s` : "No data"} <span className="font-normal text-zinc-500">({speed?.n ?? 0} replies)</span></dd></div>
          <div><dt className="text-zinc-500">Our code, slowest</dt><dd className="font-medium">{speed?.worst ? `${(speed.worst / 1000).toFixed(2)}s` : "No data"}</dd></div>
          <div><dt className="text-zinc-500">Calls to on-call phone</dt><dd className="font-medium">{alertsOn ? "On" : "Off"}</dd></div>
          <div><dt className="text-zinc-500">Last error</dt><dd className="font-medium">{err ? <Link className="underline" href={`/ops/calls/${err.call_id}`}>{String(err.data.message).slice(0, 60)}</Link> : "None"}</dd></div>
        </dl>
        <p className="mt-3 text-xs text-zinc-500">Times cover our code only. Callers also wait while Cartesia hears them and speaks.</p>
      </Card>
      <Card aside={<span className="flex gap-2 text-sm"><Link className={source === "phone" ? "font-medium" : "text-zinc-500"} href="/ops/summit-air">Real</Link><Link className={source === "test" ? "font-medium" : "text-zinc-500"} href="/ops/summit-air?source=test">Practice</Link></span>} title="Calls">
        {calls.length === 0 && <Empty>No calls yet.</Empty>}
        <ul className="divide-y divide-zinc-100">{calls.map((c) => <li key={c.id}><Link className="flex flex-wrap items-center justify-between gap-2 py-3 hover:bg-zinc-50" href={`/ops/calls/${c.id}`}><span><span className="font-medium">{c.facts?.name ?? (source === "test" ? c.id : c.source === "web" ? "Browser call" : phone(c.caller_id))}</span> <span className="text-zinc-600">{c.facts?.issue}</span> <span className="text-sm text-zinc-500">{when(c.started_at)}</span></span><span className="flex gap-2">{c.errors > 0 && <Pill tone="amber">{c.errors} errors</Pill>}<Urgency value={c.urgency} /><Outcome live={!c.ended_at && Date.now() - new Date(c.last_step ?? c.started_at).getTime() < 90_000} value={c.outcome} /></span></Link></li>)}</ul>
      </Card>
    </Shell>
  );
}
