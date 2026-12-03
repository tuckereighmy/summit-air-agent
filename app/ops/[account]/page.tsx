import Link from "next/link";
import { notFound } from "next/navigation";
import { CallList } from "@/components/call-list";
import { Refresh } from "@/components/refresh";
import { Dot, Page, phone, Pill, Urgency, when } from "@/components/ui";
import { connected, getAccount } from "@/lib/accounts";
import { sql } from "@/lib/db";

export const dynamic = "force-dynamic";
const ALERT: Record<string, [string, string]> = { new: ["Flagged, waiting for address", "red"], off: ["On-call phone is off", "amber"], calling: ["Calling on-call", "amber"], no_answer: ["No answer", "red"], failed: ["Call failed", "red"], declined: ["Declined", "red"], capped: ["Ring limit reached", "red"] };
const H2 = ({ children, href, more }: { children: React.ReactNode; href?: string; more?: string }) => <div className="flex items-baseline justify-between gap-4"><h2 className="text-xl tracking-tight">{children}</h2>{href && <Link className="text-sm text-accent-deep hover:underline" href={href}>{more}</Link>}</div>;

export default async function Overview({ params }: { params: Promise<{ account: string }> }) {
  const a = await getAccount((await params).account);
  if (!a) notFound();
  const alerts = await sql`select l.*, c.id as call from dashboard.alerts l join dashboard.calls c on c.id = l.call_id join dashboard.agents g on g.id = c.agent_id
    where g.account_id = ${a.id} and c.source <> 'test' and l.status not in ('accepted','cancelled') order by l.created_at desc limit 10`;
  const figures: [string, string][] = [["Real calls", String(a.calls)], ["Booked", String(a.booked)], ["Typical reply", a.mid ? `${(a.mid / 1000).toFixed(2)}s` : "None"], ["Last call", a.lastCall ? when(a.lastCall).split(",")[0] : "None"]];
  return (
    <Page label={a.name} sub={a.note} title={a.headline}>
      <Refresh />
      {alerts.length > 0 && <section className="rounded-xl bg-accent-soft p-6"><h2 className="text-xl tracking-tight">Open emergencies</h2><ul className="mt-3 space-y-3">{alerts.map((l) => <li className="flex flex-wrap items-center justify-between gap-2 border-l-2 border-accent pl-3" key={l.id}><Link className="min-w-0 hover:underline" href={`/ops/${a.id}/calls/${encodeURIComponent(l.call)}`}><Urgency value={l.kind} /> {l.summary} <span className="text-sm text-muted">{when(l.created_at)}</span></Link><Pill tone={ALERT[l.status]?.[1]}>{ALERT[l.status]?.[0] ?? l.status}</Pill></li>)}</ul></section>}
      <dl className="grid grid-cols-2 gap-6 lg:grid-cols-4">{figures.map(([l, v]) => <div className="flex flex-col-reverse justify-end" key={l}><dt className="mt-1 text-sm text-muted">{l}</dt><dd className="text-[44px] font-light leading-none tracking-[-0.03em] tabular-nums">{v}</dd></div>)}</dl>
      <section><H2>Health</H2>
        <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{a.checks.map((c) => <li className={`rounded-xl p-5 ${c.level === "bad" ? "bg-accent-soft" : c.level === "warn" ? "bg-warn-soft" : "bg-soft"}`} key={c.name}><p className="text-sm text-body">{c.name}</p><p className="mt-1 flex items-center gap-2 text-lg tracking-tight"><Dot level={c.level} />{c.value}</p><p className="mt-2 text-sm leading-snug text-body">{c.detail}</p></li>)}</ul>
      </section>
      <section><H2 href={`/ops/${a.id}/agents`} more="See setup">Agents</H2>
        <ul className="mt-2 divide-y divide-line">{a.agents.map((g) => <li key={g.id}><Link className="group flex flex-wrap items-center justify-between gap-3 py-4" href={`/ops/${a.id}/agents#${g.id}`}><span><span className="block font-medium group-hover:underline">{g.name}</span><span className="text-sm text-muted">{g.phone ? phone(g.phone) : connected(g) ? "Makes calls only" : "No number yet"}</span></span><span className="flex items-center gap-2 text-sm"><Dot level={connected(g) ? "good" : "none"} />{connected(g) ? "Connected" : "Not connected"}</span></Link></li>)}</ul>
      </section>
      <section><H2 href={`/ops/${a.id}/calls`} more="See all">Recent calls</H2><div className="mt-2"><CallList account={a.id} limit={6} source="real" /></div></section>
    </Page>
  );
}
