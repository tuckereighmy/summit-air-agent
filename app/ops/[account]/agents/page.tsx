import { notFound } from "next/navigation";
import { Card, Dot, Page, phone, Pill, Ruled, when } from "@/components/ui";
import { alertsOn, connected, getAccount } from "@/lib/accounts";
import { BACKUP_INSTRUCTIONS, buildInstructions, GREETING } from "@/lib/prompt";
import { DANGER_SCRIPT } from "@/lib/rules";
import saved from "@/tests/latest-results.json";

export const dynamic = "force-dynamic";
const More = ({ title, children }: { title: string; children: React.ReactNode }) => <details className="group border-t border-line py-4"><summary className="flex cursor-pointer list-none items-center justify-between font-medium">{title}<span aria-hidden className="text-xl font-light text-muted transition-transform group-open:rotate-45">+</span></summary><div className="mt-4">{children}</div></details>;
const TOOLS = ["Report danger", "Look up a member", "Find open times", "Read back the visit", "Book the visit", "Ask the office to call back"];

function InboundSetup() {
  const results = saved.results as { id: string; pass: boolean; checks?: { name: string; pass: boolean }[] }[];
  return <>
    <div className="grid gap-8 py-6 lg:grid-cols-2">
      <div><h3 className="mb-3 font-medium">Code decides</h3><ul className="space-y-3"><Ruled>Whether a call is an emergency</Ruled><Ruled>Which ZIP codes are served</Ruled><Ruled>That businesses can't be booked</Ruled><Ruled>That a visit is read back before it's booked</Ruled><Ruled>That two people can't get the same time</Ruled></ul></div>
      <div><h3 className="mb-3 font-medium">The AI talks, and can</h3><ul className="flex flex-wrap gap-2">{TOOLS.map((t) => <li className="rounded-full bg-soft px-3 py-1.5 text-sm" key={t}>{t}</li>)}</ul><h3 className="mt-6 mb-2 font-medium">First thing callers hear</h3><p className="text-[15px] leading-snug text-body">{GREETING}</p></div>
    </div>
    <More title={`Practice callers: ${results.filter((r) => r.pass).length} of ${results.length} passed`}><p className="mb-3 text-sm text-muted">By text, not by phone. {when(saved.ranAt)}, version {saved.version}, {saved.model}.</p><ul className="divide-y divide-line">{results.map((r) => <li className="flex flex-wrap items-center gap-2 py-2 text-sm" key={r.id}><Pill tone={r.pass ? "green" : "red"}>{r.pass ? "Passed" : "Failed"}</Pill><span className="font-medium">{r.id}</span><span className="text-muted">{r.checks?.filter((c) => !c.pass).map((c) => c.name).join("; ")}</span></li>)}</ul></More>
    <More title="Safety scripts, word for word"><dl className="space-y-3 text-[15px]">{Object.entries(DANGER_SCRIPT).map(([k, v]) => <div key={k}><dt className="font-medium capitalize">{k.replace("_", " ")}</dt><dd className="text-body">{v}</dd></div>)}</dl></More>
    <More title="The AI's instructions"><pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-body">{buildInstructions({ now: new Date(), callerPhone: null, callerIdMatch: [], facts: {}, urgency: null, urgencyReason: null, visitId: null, danger: null, account: null, callback: null, offered: [], prepared: null })}</pre></More>
    <More title="Backup instructions, used only if our code is down"><pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-body">{BACKUP_INSTRUCTIONS}</pre></More>
  </>;
}

export default async function Agents({ params }: { params: Promise<{ account: string }> }) {
  const a = await getAccount((await params).account);
  if (!a) notFound();
  return (
    <Page label={a.name} title="Agents">
      {a.agents.map((g) => {
        const inbound = g.id === "summit-phone", alert = g.id === "summit-alert";
        const rows: [string, string][] = [["Phone number", g.phone ? phone(g.phone) : alert ? "Calls from the inbound number" : "None yet"], ["Decides what to say", alert ? "Our code, no AI" : (inbound && process.env.REPLY_MODEL) || g.model || "Not chosen yet"], ["Voice", inbound || alert ? "Skylar, by Cartesia" : "Not chosen yet"], ["Cartesia ID", g.cartesia_agent_id ?? "Not connected"]];
        if (alert) rows.push(["Emergency calls", alertsOn() ? "On" : "Off"]);
        return <section className="scroll-mt-8" id={g.id} key={g.id}><Card aside={<span className="flex items-center gap-2 text-sm"><Dot level={connected(g) ? "good" : "none"} />{connected(g) ? "Connected" : "Not connected"}</span>} title={g.name}>
          <dl className="divide-y divide-line">{rows.map(([l, v]) => <div className="flex flex-wrap justify-between gap-x-6 gap-y-1 py-3 text-[15px]" key={l}><dt className="text-muted">{l}</dt><dd className="break-all">{v}</dd></div>)}</dl>
          {inbound && <div className="border-t border-line"><InboundSetup /></div>}
          {alert && <p className="border-t border-line py-4 text-[15px] text-body">Rings the on-call person about an emergency, reads a summary, and waits for them to say accept. It tries twice.</p>}
          {!inbound && !alert && <div className="border-t border-line py-5"><h3 className="mb-3 font-medium">Left to do before it can take calls</h3><ul className="space-y-3">{!g.phone && <Ruled>Get a phone number</Ruled>}{!connected(g) && <Ruled>Build it in Cartesia</Ruled>}<Ruled>Write its rules and instructions in code</Ruled><Ruled>Write practice callers and run them</Ruled></ul></div>}
        </Card></section>;
      })}
    </Page>
  );
}
