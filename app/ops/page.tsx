import Link from "next/link";
import { Refresh } from "@/components/refresh";
import { Dot, Empty, Page, PRIMARY, when } from "@/components/ui";
import { getAccounts } from "@/lib/accounts";

export const dynamic = "force-dynamic";
export default async function Accounts() {
  const accounts = await getAccounts();
  return (
    <Page action={<Link className={PRIMARY} href="/ops/new">Add account</Link>} title="Accounts">
      <Refresh seconds={5} />
      {accounts.length === 0 && <Empty>No accounts yet.</Empty>}
      <ul className="grid gap-4 lg:grid-cols-2">{accounts.map((a) => (
        <li key={a.id}><Link className="block h-full rounded-xl border border-line p-6 transition-colors hover:border-ink" href={`/ops/${a.id}`}>
          <p className="flex items-center gap-2 text-sm text-body"><Dot level={a.level} />{a.headline}</p>
          <p className="mt-2 text-2xl tracking-tight">{a.name}</p>
          <p className="mt-1 text-sm text-muted">{a.note}</p>
          <dl className="mt-8 grid grid-cols-3 gap-4">{([["Calls", a.calls], ["Agents", a.agents.length], ["Open emergencies", a.openAlerts]] as const).map(([l, v]) => <div className="flex flex-col-reverse justify-end" key={l}><dt className="text-sm text-muted">{l}</dt><dd className={`text-4xl font-light tracking-tight tabular-nums ${l === "Open emergencies" && v ? "text-accent" : ""}`}>{v}</dd></div>)}</dl>
          <p className="mt-6 text-sm text-muted">{a.lastCall ? `Last real call ${when(a.lastCall)}` : "No real calls yet"}</p>
        </Link></li>))}</ul>
    </Page>
  );
}
