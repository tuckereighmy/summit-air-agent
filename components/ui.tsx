import Link from "next/link";

const WHEN = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
export const when = (d: any) => (d ? WHEN.format(new Date(d)) : "");
export const phone = (d?: string | null) => { const x = (d ?? "").replace(/\D/g, "").slice(-10); return x.length === 10 ? `(${x.slice(0, 3)}) ${x.slice(3, 6)}-${x.slice(6)}` : "Unknown number"; };

const TONE: Record<string, string> = { red: "bg-accent-soft text-accent-deep", amber: "bg-warn-soft text-warn", green: "bg-good-soft text-good", gray: "bg-soft text-body", blue: "bg-ink text-white" };
export const Pill = ({ tone = "gray", children }: { tone?: string; children: React.ReactNode }) => <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium leading-none ${TONE[tone]}`}>{children}</span>;

export const URGENCY: Record<string, [string, string]> = { danger: ["Danger", "red"], priority: ["Priority", "amber"], standard: ["Standard", "gray"], maintenance: ["Maintenance", "gray"] };
export const OUTCOME: Record<string, [string, string]> = { booked: ["Booked", "green"], booked_priority: ["Booked, priority", "green"], safety: ["Sent to 911", "red"], callback: ["Callback needed", "amber"], declined_commercial: ["Business, declined", "gray"], out_of_area: ["Out of area", "gray"], no_result: ["No result", "gray"] };
export const Urgency = ({ value }: { value?: string | null }) => value && URGENCY[value] ? <Pill tone={URGENCY[value][1]}>{URGENCY[value][0]}</Pill> : null;
export const Outcome = ({ value, live }: { value?: string | null; live?: boolean }) => value && OUTCOME[value] ? <Pill tone={OUTCOME[value][1]}>{OUTCOME[value][0]}</Pill> : <Pill tone={live ? "blue" : "gray"}>{live ? "On the call" : "No result"}</Pill>;

const DOT: Record<string, string> = { good: "bg-good", warn: "bg-amber-500", bad: "bg-accent", none: "bg-zinc-300" };
export const Dot = ({ level }: { level: string }) => <span aria-hidden className={`inline-block size-2 shrink-0 rounded-full ${DOT[level]}`} />;
export const Label = ({ children }: { children: React.ReactNode }) => <p className="font-mono text-xs text-accent-deep">{children}</p>;
export const PRIMARY = "inline-flex h-10 items-center justify-center whitespace-nowrap rounded-full bg-accent px-5 text-[15px] font-bold tracking-tight text-white transition-colors hover:bg-accent-deep";
export const QUIET = "inline-flex h-10 items-center justify-center whitespace-nowrap rounded-full bg-soft px-5 text-[15px] font-medium text-ink transition-colors hover:bg-line";

/** The top of every dashboard page. */
export function Page({ label, title, sub, action, children }: { label?: React.ReactNode; title: string; sub?: React.ReactNode; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-8 md:py-12">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">{label && <Label>{label}</Label>}<h1 className="mt-1.5 text-[32px] font-normal leading-tight tracking-[-0.02em] sm:text-[40px]">{title}</h1>{sub && <div className="mt-2 max-w-2xl text-body">{sub}</div>}</div>
        {action}
      </div>
      <div className="mt-8 space-y-10">{children}</div>
    </main>
  );
}
export function Shell({ title, sub, crumbs, children }: { title: string; sub?: React.ReactNode; crumbs?: [string, string][]; children: React.ReactNode }) {
  return <Page label={crumbs?.map(([l, h], i) => <span key={h}>{i > 0 && " / "}<Link className="hover:underline" href={h}>{l}</Link></span>)} sub={sub} title={title}>{children}</Page>;
}
export const Card = ({ title, aside, children }: { title?: string; aside?: React.ReactNode; children: React.ReactNode }) => (
  <section>
    {title && <header className="mb-3 flex items-center justify-between gap-3"><h2 className="text-xl font-normal tracking-tight">{title}</h2>{aside}</header>}
    <div className="rounded-xl border border-line bg-white px-5 py-3">{children}</div>
  </section>
);
export const Empty = ({ children }: { children: React.ReactNode }) => <p className="py-2 text-sm text-muted">{children}</p>;
/** Text marked with Revin's orange rule. */
export const Ruled = ({ children }: { children: React.ReactNode }) => <li className="border-l-2 border-accent pl-3 text-[15px] leading-snug text-body">{children}</li>;
