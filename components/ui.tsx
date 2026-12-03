import Link from "next/link";

const WHEN = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
export const when = (d: any) => (d ? WHEN.format(new Date(d)) : "");
export const phone = (d?: string | null) => { const x = (d ?? "").replace(/\D/g, "").slice(-10); return x.length === 10 ? `(${x.slice(0, 3)}) ${x.slice(3, 6)}-${x.slice(6)}` : "Unknown number"; };

const TONE: Record<string, string> = { red: "bg-red-100 text-red-800", amber: "bg-amber-100 text-amber-900", green: "bg-emerald-100 text-emerald-800", gray: "bg-zinc-100 text-zinc-700", blue: "bg-sky-100 text-sky-800" };
export const Pill = ({ tone = "gray", children }: { tone?: string; children: React.ReactNode }) => <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${TONE[tone]}`}>{children}</span>;

export const URGENCY: Record<string, [string, string]> = { danger: ["Danger", "red"], priority: ["Priority", "amber"], standard: ["Standard", "gray"], maintenance: ["Maintenance", "blue"] };
export const OUTCOME: Record<string, [string, string]> = { booked: ["Booked", "green"], booked_priority: ["Booked, priority", "green"], safety: ["Sent to 911", "red"], callback: ["Callback needed", "amber"], declined_commercial: ["Business, declined", "gray"], no_result: ["No result", "gray"] };
export const Urgency = ({ value }: { value?: string | null }) => value && URGENCY[value] ? <Pill tone={URGENCY[value][1]}>{URGENCY[value][0]}</Pill> : null;
export const Outcome = ({ value, live }: { value?: string | null; live?: boolean }) => value && OUTCOME[value] ? <Pill tone={OUTCOME[value][1]}>{OUTCOME[value][0]}</Pill> : <Pill tone={live ? "blue" : "gray"}>{live ? "On the call" : "No result"}</Pill>;

export function Shell({ title, sub, crumbs, children }: { title: string; sub?: React.ReactNode; crumbs?: [string, string][]; children: React.ReactNode }) {
  return (
    <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
      {crumbs && <nav className="mb-3 flex flex-wrap gap-x-2 text-sm text-zinc-500">{crumbs.map(([l, h]) => <span key={h}><Link className="hover:text-zinc-900" href={h}>{l}</Link> <span aria-hidden>/</span></span>)}</nav>}
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      {sub && <p className="mt-1 text-zinc-600">{sub}</p>}
      <div className="mt-6 space-y-6">{children}</div>
    </main>
  );
}
export const Card = ({ title, aside, children }: { title?: string; aside?: React.ReactNode; children: React.ReactNode }) => (
  <section className="rounded-xl border border-zinc-200 bg-white">
    {title && <header className="flex items-center justify-between gap-3 border-b border-zinc-100 px-4 py-3"><h2 className="font-medium">{title}</h2>{aside}</header>}
    <div className="px-4 py-3">{children}</div>
  </section>
);
export const Empty = ({ children }: { children: React.ReactNode }) => <p className="py-2 text-sm text-zinc-500">{children}</p>;
