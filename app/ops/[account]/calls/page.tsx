import Link from "next/link";
import { notFound } from "next/navigation";
import { CallList } from "@/components/call-list";
import { Refresh } from "@/components/refresh";
import { Page } from "@/components/ui";
import { getAccount } from "@/lib/accounts";

export const dynamic = "force-dynamic";
export default async function Calls({ params, searchParams }: { params: Promise<{ account: string }>; searchParams: Promise<{ source?: string }> }) {
  const a = await getAccount((await params).account);
  if (!a) notFound();
  const source = (await searchParams).source === "test" ? "test" : "real";
  const tab = (s: string, l: string, q = "") => <Link aria-current={source === s ? "page" : undefined} className={`rounded-full px-4 py-1.5 text-sm ${source === s ? "bg-white font-medium" : "text-muted hover:text-ink"}`} href={`/ops/${a.id}/calls${q}`}>{l}</Link>;
  return <Page action={<div className="flex rounded-full bg-soft p-1">{tab("real", "Real")}{tab("test", "Practice", "?source=test")}</div>} label={a.name} sub={source === "test" ? "Scripted callers, by text. These never count toward health." : undefined} title="Calls"><Refresh /><CallList account={a.id} limit={50} source={source} /></Page>;
}
