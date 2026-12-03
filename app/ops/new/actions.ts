"use server";
import { createHash, timingSafeEqual } from "node:crypto";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { sql } from "@/lib/db";

const same = (a: string, b: string) => timingSafeEqual(createHash("sha256").update(a).digest(), createHash("sha256").update(b).digest());
/** An action can be sent to any page, so it checks the password itself too. */
async function allowed() {
  if (process.env.NODE_ENV === "development") return true;
  const given = (await headers()).get("authorization") ?? "", password = process.env.OPS_PASSWORD;
  if (!password || !given.startsWith("Basic ")) return false;
  try { return same(atob(given.slice(6)).split(":").slice(1).join(":"), password); } catch { return false; }
}

const Form = z.object({
  name: z.string().trim().min(2, "Enter the company name.").max(60, "Keep the name under 60 characters."),
  note: z.string().trim().max(160, "Keep the description under 160 characters."),
  agent: z.string().trim().min(2, "Enter a name for the agent.").max(60, "Keep the agent name under 60 characters."),
  phone: z.string().trim().transform((s) => s.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "")).refine((s) => s === "" || s.length === 10, "Enter a 10-digit US number, or leave it blank."),
  cartesia: z.string().trim().refine((s) => s === "" || /^agent_[A-Za-z0-9]+$/.test(s), "A Cartesia ID starts with agent_."),
});
export type State = { errors: Record<string, string>; values: Record<string, string> };

export async function addAccount(_: State, data: FormData): Promise<State> {
  const values = Object.fromEntries([...data.entries()].filter(([k, v]) => k in Form.shape && typeof v === "string")) as Record<string, string>;
  if (!(await allowed())) return { errors: { form: "You need the internal password to do this." }, values };
  const p = Form.safeParse({ name: "", note: "", agent: "", phone: "", cartesia: "", ...values });
  if (!p.success) return { errors: Object.fromEntries(p.error.issues.map((i) => [String(i.path[0]), i.message])), values };
  const id = p.data.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  if (!id || ["new", "how", "calls"].includes(id)) return { errors: { name: "Pick a different name." }, values };
  const phone = p.data.phone ? `+1${p.data.phone}` : null;
  if (phone && (await sql`select 1 from dashboard.agents where phone = ${phone}`).length) return { errors: { phone: "Another agent already uses this number." }, values };
  // One statement, so there's never an account without its agent.
  let rows;
  try {
    rows = await sql`with a as (insert into dashboard.accounts (id, name, note) values (${id}, ${p.data.name}, ${p.data.note}) on conflict do nothing returning id)
      insert into dashboard.agents (id, account_id, name, phone, cartesia_agent_id) select ${`${id}-phone`}, a.id, ${p.data.agent}, ${phone}, ${p.data.cartesia || null} from a returning account_id`;
  } catch (e: any) { console.error("add account", e?.message); return { errors: { form: "Couldn't save. Try again." }, values }; }
  if (!rows.length) return { errors: { name: "An account with this name already exists." }, values };
  redirect(`/ops/${id}`);
}
