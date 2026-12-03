"use client";
import Link from "next/link";
import { useActionState } from "react";
import { PRIMARY, QUIET } from "@/components/ui";
import { addAccount, type State } from "./actions";

const START: State = { errors: {}, values: { agent: "Inbound phone agent" } };
export function NewAccountForm() {
  const [s, action, busy] = useActionState(addAccount, START);
  const field = (name: string, label: string, hint?: string, extra: React.ComponentProps<"input"> = {}) => (
    <div>
      <label className="block text-[15px] font-medium" htmlFor={name}>{label}</label>
      <input aria-describedby={`${name}-help`} aria-invalid={!!s.errors[name]} className="mt-1.5 h-11 w-full rounded-xl border border-line bg-white px-3.5 text-base outline-offset-0 aria-invalid:border-accent" defaultValue={s.values[name] ?? ""} id={name} key={s.values[name]} name={name} {...extra} />
      <p className={`mt-1.5 text-sm ${s.errors[name] ? "text-accent-deep" : "text-muted"}`} id={`${name}-help`}>{s.errors[name] ?? hint}</p>
    </div>);
  return (
    <form action={action} className="max-w-lg space-y-5" noValidate>
      {field("name", "Company name", undefined, { autoFocus: true, required: true })}
      {field("note", "What they do", "For example: residential plumbing, 12 technicians.")}
      {field("agent", "Agent name", undefined, { required: true })}
      {field("phone", "Phone number", "Leave blank if there isn't one yet.", { type: "tel" })}
      {field("cartesia", "Cartesia agent ID", "Leave blank if it isn't built yet.")}
      {s.errors.form && <p className="text-sm text-accent-deep" role="alert">{s.errors.form}</p>}
      <div className="flex gap-3 pt-2"><button className={`${PRIMARY} disabled:opacity-60`} disabled={busy} type="submit">{busy ? "Adding" : "Add account"}</button><Link className={QUIET} href="/ops">Cancel</Link></div>
    </form>
  );
}
