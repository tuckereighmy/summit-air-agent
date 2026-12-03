import Link from "next/link";
import { Refresh } from "@/components/refresh";
import { Card, Pill, Shell } from "@/components/ui";
import { sql } from "@/lib/db";

export const dynamic = "force-dynamic";
export default async function Accounts() {
  const accounts = await sql`select a.*, (select count(*)::int from dashboard.agents g where g.account_id = a.id) as agents,
    (select count(*)::int from dashboard.calls c join dashboard.agents g on g.id = c.agent_id where g.account_id = a.id and c.source = 'phone') as calls,
    (select count(*)::int from dashboard.alerts l join dashboard.calls c on c.id = l.call_id where c.source = 'phone' and l.status <> 'accepted') as alerts,
    (select count(distinct s.call_id)::int from dashboard.call_steps s join dashboard.calls c on c.id = s.call_id where c.source = 'phone' and (s.kind = 'error' or s.data ? 'failed')) as errors
    from dashboard.accounts a order by a.name`;
  return (
    <Shell title="Accounts" sub="Internal. Never show this page to a customer.">
      <Refresh seconds={5} />
      {accounts.map((a) => (
        <Link className="block" href={`/ops/${a.id}`} key={a.id}><Card><div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-lg font-medium">{a.name}</p><p className="text-sm text-zinc-600">{a.note}</p></div>
          <div className="flex flex-wrap gap-2"><Pill>{a.agents} agent</Pill><Pill>{a.calls} phone calls</Pill><Pill tone={a.alerts ? "red" : "green"}>{a.alerts} open emergencies</Pill><Pill tone={a.errors ? "amber" : "green"}>{a.errors} calls with errors</Pill></div></div></Card></Link>))}
    </Shell>
  );
}
