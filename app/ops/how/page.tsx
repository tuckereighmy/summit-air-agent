import { Card, Empty, Pill, Shell, when } from "@/components/ui";
import { BACKUP_INSTRUCTIONS, buildInstructions } from "@/lib/prompt";
import saved from "@/tests/latest-results.json";
import { DANGER_SCRIPT } from "@/lib/rules";

export const dynamic = "force-dynamic";
export default function How() {
  const tests: any = saved;
  return (
    <Shell crumbs={[["Accounts", "/ops"], ["Summit Air", "/ops/summit-air"]]} title="How the agent works" sub="Cartesia handles the phone, hearing and speaking. Our code makes the decisions.">
      <Card title="What happens each time the caller speaks"><ol className="list-decimal space-y-1 pl-5"><li>Plain code checks for gas, carbon monoxide, smoke and fire. If it finds one, the caller hears a fixed script and the AI is skipped.</li><li>The AI replies, using six tools to find times, book and make callbacks.</li><li>Beside the reply, a second AI writes down the job details and code rates how urgent it is.</li><li>Every step is saved.</li></ol></Card>
      <Card title="Things code decides, not the AI"><ul className="list-disc space-y-1 pl-5"><li>Whether a call is an emergency, once the facts are known</li><li>Which ZIP codes are served</li><li>That businesses can't be booked</li><li>That a visit must be read back, and the caller must answer, before it's booked</li><li>That two people can't get the same time</li></ul></Card>
      <Card aside={tests && <Pill tone={tests.results.every((r: any) => r.pass) ? "green" : "amber"}>{tests.results.filter((r: any) => r.pass).length} of {tests.results.length} passed</Pill>} title="Practice callers">
        {!tests ? <Empty>No saved run.</Empty> : <><p className="mb-2 text-sm text-zinc-500">By text, not by phone. {when(tests.ranAt)}, version {tests.version}, {tests.model}.</p><ul className="divide-y divide-zinc-100">{tests.results.map((r: any) => <li className="py-2 text-sm" key={r.id}><Pill tone={r.pass ? "green" : "red"}>{r.pass ? "Passed" : "Failed"}</Pill> <span className="ml-2 font-medium">{r.id}</span> <span className="text-zinc-500">{r.checks?.filter((c: any) => !c.pass).map((c: any) => c.name).join("; ")}</span></li>)}</ul></>}
      </Card>
      <Card title="Safety scripts, word for word">{Object.entries(DANGER_SCRIPT).map(([k, v]) => <p className="py-1 text-sm" key={k}><strong>{k.replace("_", " ")}:</strong> {v}</p>)}</Card>
      <Card title="The AI's instructions"><pre className="whitespace-pre-wrap text-sm">{buildInstructions({ now: new Date(), callerPhone: null, callerIdMatch: [], facts: {}, urgency: null, urgencyReason: null, visitId: null, danger: null, account: null, offered: [], prepared: null })}</pre></Card>
      <Card title="Backup instructions, used only if our code is down"><pre className="whitespace-pre-wrap text-sm">{BACKUP_INSTRUCTIONS}</pre></Card>
    </Shell>
  );
}
