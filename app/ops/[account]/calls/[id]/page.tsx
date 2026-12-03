import { notFound } from "next/navigation";
import { Refresh } from "@/components/refresh";
import { Card, Empty, Outcome, phone, Pill, Shell, Urgency, when } from "@/components/ui";
import { sql } from "@/lib/db";

export const dynamic = "force-dynamic";
const NEED: [string, string][] = [["issue", "What's wrong"], ["started", "When it started"], ["property_type", "Home or business"], ["street", "Address"], ["zip", "ZIP"], ["name", "Name"], ["callback_phone", "Callback number"], ["says_member", "Member"], ["system", "System"], ["access", "Getting in"], ["someone_at_risk", "Anyone at risk"], ["who_is_at_risk", "Who"], ["renter", "Renter"]];

export default async function Call({ params }: { params: Promise<{ account: string; id: string }> }) {
  const { account: accountId, id } = await params;
  const [c] = await sql`select c.*, a.name as account_name from dashboard.calls c join dashboard.agents g on g.id = c.agent_id join dashboard.accounts a on a.id = g.account_id where c.id = ${decodeURIComponent(id)} and a.id = ${accountId}`;
  if (!c) notFound();
  const steps = await sql`select * from dashboard.call_steps where call_id = ${c.id} order by id`;
  const [visit] = await sql`select * from servicetitan.visits where call_id = ${c.id}`;
  const callbacks = await sql`select * from servicetitan.callbacks where call_id = ${c.id}`;
  const live = !c.ended_at && steps.length > 0 && Date.now() - new Date(steps.at(-1)!.created_at).getTime() < 90_000;
  const turns = [...new Set(steps.map((s) => s.turn))];
  const steps2 = [["Safety", c.state?.danger ? "bad" : steps.length ? "ok" : ""], ["Home or business", c.facts?.property_type ? "ok" : ""], ["Service area", c.facts?.zip ? "ok" : ""], ["Member", c.state?.lookup || c.facts?.says_member !== undefined ? "ok" : ""], ["Problem", c.facts?.issue_type ? "ok" : ""], ["Urgency", c.urgency ? (c.urgency === "priority" || c.urgency === "danger" ? "bad" : "ok") : ""], ["Details", c.state?.prepared ? "ok" : ""], ["Booked", c.state?.visitId ? "ok" : ""]] as const;
  return (
    <Shell crumbs={[[c.account_name, `/ops/${accountId}`], ["Calls", `/ops/${accountId}/calls`]]} title={c.facts?.name ?? phone(c.caller_id)} sub={<span className="flex flex-wrap items-center gap-2">{when(c.started_at)} <Urgency value={c.urgency} /> <Outcome live={live} value={c.outcome} /> <span className="text-sm">version {c.version}</span>{c.end_reason && <span className="text-sm">ended: {c.end_reason.replaceAll("_", " ")}</span>}</span>}>
      {live && <Refresh seconds={2} />}
      <ol className="flex flex-wrap gap-2">{steps2.map(([l, s]) => <li className={`rounded-full border px-3 py-1.5 text-sm ${s === "ok" ? "border-transparent bg-good-soft text-good" : s === "bad" ? "border-transparent bg-accent-soft font-medium text-accent-deep" : "border-line text-muted"}`} key={l}>{l}</li>)}</ol>
      {c.urgency_reason && <Card title="Why it was rated this way"><p>{c.urgency_reason}</p></Card>}
      <div className="grid gap-8 lg:grid-cols-2">
        <Card title="What the technician needs"><dl className="space-y-1 text-sm">{NEED.map(([k, l]) => { const v = c.facts?.[k]; return <div className="flex justify-between gap-4" key={k}><dt className="text-muted">{l}</dt><dd className={`text-right ${v === undefined ? "text-warn" : ""}`}>{v === undefined ? "Missing" : v === true ? "Yes" : v === false ? "No" : String(v)}</dd></div>; })}</dl></Card>
        <Card title="Result">{visit ? <p>Visit {visit.id} booked for {visit.name}.</p> : <Empty>No visit booked.</Empty>}{callbacks.map((b) => <p className="mt-2 text-sm" key={b.id}>Callback: {b.reason.replaceAll("_", " ")}. {b.summary}</p>)}</Card>
      </div>
      <Card title="Step by step">
        {turns.map((t) => <div className="border-b border-line py-3 last:border-0" key={t}><p className="mb-1 text-xs text-muted">Turn {t}</p>{steps.filter((s) => s.turn === t).sort((a, b) => ORDER(a.kind) - ORDER(b.kind) || Number(a.id) - Number(b.id)).map((s) => <Step key={s.id} s={s} />)}</div>)}
      </Card>
    </Shell>
  );
}
const ORDER = (k: string) => ["heard", "quiet", "rule", "alert", "tool", "error", "interrupted", "said", "phone", "notes", "timing"].indexOf(k);

function Step({ s }: { s: any }) {
  const d = s.data ?? {}; const ms = s.ms ? <span className="ml-2 text-xs text-muted">{s.ms}ms</span> : null;
  const Row = ({ label, tone, children }: any) => <div className="flex gap-3 py-1 text-sm"><span className="w-16 shrink-0"><Pill tone={tone}>{label}</Pill></span><div className="min-w-0 flex-1">{children}{ms}</div></div>;
  if (s.kind === "heard") return <Row label="Heard" tone="blue">{d.text}</Row>;
  if (s.kind === "quiet") return <Row label="Quiet" tone="gray"><span className="text-muted">The caller went quiet</span></Row>;
  if (s.kind === "said") return <Row label="Said" tone="green">{d.text || <em className="text-muted">nothing</em>}{d.scripted && <span className="ml-2"><Pill>word-for-word script</Pill></span>}</Row>;
  if (s.kind === "rule") return <Row label="Rule" tone="amber"><strong>{d.rule}</strong>: {d.because}</Row>;
  if (s.kind === "alert") return <Row label="Alert" tone="red">{d.summary}</Row>;
  if (s.kind === "tool") return <Row label="Tool" tone={d.failed || d.result?.error ? "red" : "gray"}><details><summary className="cursor-pointer">{d.name}{d.failed ? " failed" : d.result?.error ? `: ${d.result.error}` : ""}</summary><pre className="mt-1 overflow-x-auto whitespace-pre-wrap rounded bg-soft p-2 text-xs">{JSON.stringify({ asked: d.args, got: d.result ?? d.failed }, null, 1)}</pre></details></Row>;
  if (s.kind === "notes") return <Row label="Notes" tone="gray"><details><summary className="cursor-pointer text-muted">{Object.keys(d).length} details saved</summary><pre className="mt-1 overflow-x-auto whitespace-pre-wrap rounded bg-soft p-2 text-xs">{JSON.stringify(d, null, 1)}</pre></details></Row>;
  if (s.kind === "timing") return <Row label="Time" tone="gray"><span className="text-muted">database {d.database}ms, first words {d.firstWords}ms, finished {d.total}ms</span></Row>;
  if (s.kind === "error") return <Row label="Error" tone="red">{d.where}: {d.message}</Row>;
  if (s.kind === "interrupted") return <Row label="Cut off" tone="amber">Caller spoke over the agent</Row>;
  return <Row label={s.kind} tone="gray">{JSON.stringify(d)}</Row>;
}
