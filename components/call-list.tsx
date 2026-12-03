import Link from "next/link";
import { Empty, Outcome, phone, Pill, Urgency, when } from "@/components/ui";
import { sql } from "@/lib/db";

export async function CallList({ account, source, limit }: { account: string; source: "real" | "test"; limit: number }) {
  const calls = await sql`select c.*, (select count(*)::int from dashboard.call_steps s where s.call_id = c.id and (s.kind = 'error' or s.data ? 'failed')) as errors,
    (select max(s.created_at) from dashboard.call_steps s where s.call_id = c.id) as last_step from dashboard.calls c join dashboard.agents g on g.id = c.agent_id
    where g.account_id = ${account} and (c.source = 'test') = (${source} = 'test') order by c.started_at desc limit ${limit}`;
  if (!calls.length) return <Empty>No {source === "test" ? "practice" : "real"} calls yet.</Empty>;
  return <ul className="divide-y divide-line">{calls.map((c) => (
    <li key={c.id}><Link className="group grid gap-x-6 gap-y-2 py-4 sm:grid-cols-[1fr_auto] sm:items-center" href={`/ops/${account}/calls/${encodeURIComponent(c.id)}`}>
      <span className="min-w-0"><span className="block truncate font-medium group-hover:underline">{c.facts?.name ?? (source === "test" ? c.id : c.source === "web" ? "Browser call" : phone(c.caller_id))}</span><span className="block truncate text-sm text-muted">{when(c.started_at)}{c.facts?.issue ? `. ${c.facts.issue}` : ""}</span></span>
      <span className="flex flex-wrap gap-1.5">{c.errors > 0 && <Pill tone="amber">{c.errors} {c.errors === 1 ? "error" : "errors"}</Pill>}<Urgency value={c.urgency} /><Outcome live={!c.ended_at && Date.now() - new Date(c.last_step ?? c.started_at).getTime() < 90_000} value={c.outcome} /></span>
    </Link></li>))}</ul>;
}
