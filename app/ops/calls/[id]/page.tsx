import { notFound, redirect } from "next/navigation";
import { sql } from "@/lib/db";

/** Old links. Calls now live under their account. */
export default async function OldCall({ params }: { params: Promise<{ id: string }> }) {
  const id = decodeURIComponent((await params).id);
  const [c] = await sql`select g.account_id from dashboard.calls c join dashboard.agents g on g.id = c.agent_id where c.id = ${id}`;
  if (!c) notFound();
  redirect(`/ops/${c.account_id}/calls/${encodeURIComponent(id)}`);
}
