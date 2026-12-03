"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";

const DOT: Record<string, string> = { good: "bg-good", warn: "bg-amber-500", bad: "bg-accent", none: "bg-zinc-300" };
type Item = { id: string; name: string; level: string; headline: string };

export function OpsNav({ accounts }: { accounts: Item[] }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null), button = useRef<HTMLButtonElement>(null);
  const current = accounts.find((a) => a.id === path.split("/")[2]);
  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); button.current?.focus(); } };
    document.addEventListener("pointerdown", away); document.addEventListener("keydown", key);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", key); };
  }, [open]);

  const base = current ? `/ops/${current.id}` : "";
  const links: [string, string][] = current ? [["Overview", base], ["Agents", `${base}/agents`], ["Calls", `${base}/calls`]] : [];
  if (current?.id === "summit-air") links.push(["Schedule", "/schedule"]);
  return (
    <aside className="border-b border-line bg-soft md:sticky md:top-0 md:h-dvh md:w-64 md:shrink-0 md:border-r md:border-b-0">
      <div className="flex flex-col gap-3 p-3 md:h-full md:p-4">
        <div className="relative" ref={box}>
          <button aria-expanded={open} aria-controls="account-list" className="flex w-full items-center gap-3 rounded-xl border border-line bg-white px-3 py-2.5 text-left transition-colors hover:border-zinc-300" onClick={() => setOpen(!open)} ref={button} type="button">
            <Mark name={current?.name} />
            <span className="min-w-0 flex-1"><span className="block truncate text-[15px] font-medium">{current?.name ?? "All accounts"}</span><span className="block truncate text-xs text-muted">{current?.headline ?? `${accounts.length} ${accounts.length === 1 ? "account" : "accounts"}`}</span></span>
            <svg aria-hidden className="size-4 text-muted" fill="none" stroke="currentColor" strokeWidth="1.6" viewBox="0 0 16 16"><path d="m5 6 3-3 3 3M5 10l3 3 3-3" /></svg>
          </button>
          {open && (
            <div className="absolute inset-x-0 top-full z-20 mt-2 rounded-xl border border-line bg-white p-1.5 shadow-[0_12px_32px_rgba(26,25,25,0.12)]" id="account-list">
              <div className="max-h-72 overflow-y-auto">{accounts.map((a) => (
                <Link aria-current={a.id === current?.id ? "true" : undefined} className={`flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-soft ${a.id === current?.id ? "bg-soft" : ""}`} href={`/ops/${a.id}`} key={a.id}>
                  <Mark name={a.name} /><span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{a.name}</span><span className="block truncate text-xs text-muted">{a.headline}</span></span><span aria-hidden className={`size-2 rounded-full ${DOT[a.level]}`} />
                </Link>))}</div>
              <div className="mt-1.5 border-t border-line pt-1.5 text-sm">
                <Link className="block rounded-lg px-2 py-2 hover:bg-soft" href="/ops">All accounts</Link>
                <Link className="block rounded-lg px-2 py-2 font-medium text-accent-deep hover:bg-accent-soft" href="/ops/new">Add account</Link>
              </div>
            </div>)}
        </div>
        {links.length > 0 && <nav aria-label="Account" className="flex gap-1 overflow-x-auto md:flex-col">{links.map(([l, h]) => { const on = h === base ? path === h : path.startsWith(h); return <Link aria-current={on ? "page" : undefined} className={`whitespace-nowrap rounded-full px-3 py-2 text-[15px] ${on ? "bg-white font-medium text-ink" : "text-body hover:bg-white/70"}`} href={h} key={h}>{l}</Link>; })}</nav>}
        <p className="mt-auto hidden text-xs text-muted md:block">Internal. Never show to a customer.</p>
      </div>
    </aside>
  );
}
const Mark = ({ name }: { name?: string }) => <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-lg bg-ink text-xs font-bold text-white">{name ? name.split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase() : "All"}</span>;
