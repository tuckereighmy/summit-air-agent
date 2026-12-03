import { OpsNav } from "@/components/ops-nav";
import { getAccounts } from "@/lib/accounts";

export const dynamic = "force-dynamic";
export default async function OpsLayout({ children }: { children: React.ReactNode }) {
  const accounts = await getAccounts();
  return <div className="min-h-dvh md:flex"><OpsNav accounts={accounts.map(({ id, name, level, headline }) => ({ id, name, level, headline }))} /><div className="min-w-0 flex-1">{children}</div></div>;
}
