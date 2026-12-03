/** What the dashboard knows about each account: its agents, and whether it's healthy. */
import saved from "@/tests/latest-results.json";
import { sql } from "./db";

export type Level = "good" | "warn" | "bad" | "none";
export type Check = { name: string; level: Level; value: string; detail: string };
export type AgentRow = { id: string; account_id: string; name: string; phone: string | null; cartesia_agent_id: string | null; model: string | null };
export type Account = { id: string; name: string; note: string | null; agents: AgentRow[]; level: Level; headline: string; checks: Check[]; calls: number; booked: number; openAlerts: number; lastCall: string | null; mid: number | null; replies: number };

/** The practice callers only cover this agent. */
const TESTED_AGENT = "summit-phone";
export const SLOW_MS = 1500;
export const alertsOn = () => process.env.ALERT_CALLS === "on" && !!process.env.ON_CALL_PHONE && !!process.env.CARTESIA_API_KEY;
/** Connected means Cartesia has it. An agent with no number only makes calls. */
export const connected = (g: AgentRow) => !!g.cartesia_agent_id;

export async function getAccounts(): Promise<Account[]> {
  const [accounts, agents, calls, alerts, errors, speed] = await Promise.all([
    sql`select * from dashboard.accounts order by name`,
    sql`select * from dashboard.agents order by (phone is null), name`,
    sql`select g.account_id, count(*)::int as n, count(*) filter (where c.outcome in ('booked','booked_priority'))::int as booked, max(c.started_at) as last
      from dashboard.calls c join dashboard.agents g on g.id = c.agent_id where c.source <> 'test' group by 1`,
    sql`select g.account_id, count(*)::int as n from dashboard.alerts l join dashboard.calls c on c.id = l.call_id join dashboard.agents g on g.id = c.agent_id
      where c.source <> 'test' and l.status not in ('accepted','cancelled') group by 1`,
    sql`select g.account_id, count(distinct s.call_id)::int as n from dashboard.call_steps s join dashboard.calls c on c.id = s.call_id join dashboard.agents g on g.id = c.agent_id
      where c.source <> 'test' and s.created_at > now() - interval '7 days' and (s.kind = 'error' or s.data ? 'failed') group by 1`,
    sql`select g.account_id, percentile_cont(0.5) within group (order by (s.data->>'firstWords')::int)::int as mid, count(*)::int as n
      from dashboard.call_steps s join dashboard.calls c on c.id = s.call_id join dashboard.agents g on g.id = c.agent_id
      where c.source <> 'test' and s.kind = 'timing' and (s.data->>'firstWords')::int > 0 group by 1`,
  ]);
  const of = (rows: Record<string, any>[], id: string) => rows.find((r) => r.account_id === id);

  return accounts.map((a) => {
    const mine = agents.filter((g) => g.account_id === a.id) as AgentRow[];
    const line = mine.find((g) => g.phone && connected(g));
    const n = of(calls, a.id)?.n ?? 0, open = of(alerts, a.id)?.n ?? 0, bad = of(errors, a.id)?.n ?? 0, sp = of(speed, a.id);
    const last = of(calls, a.id)?.last ?? null;
    const checks: Check[] = [
      !line ? { name: "Phone line", level: "bad", value: "Not connected", detail: "No agent has both a phone number and a Cartesia connection." }
        : n ? { name: "Phone line", level: "good", value: "Taking calls", detail: "Real calls have reached this agent." }
          : { name: "Phone line", level: "warn", value: "Not proven", detail: "Connected, but no real call has reached it yet." },
      { name: "Open emergencies", level: open ? "bad" : n ? "good" : "none", value: open ? `${open} open` : n ? "None" : "No calls yet", detail: "Emergencies nobody on call has accepted." },
      mine.some((g) => !g.phone && connected(g))
        ? { name: "On-call phone", level: alertsOn() ? "good" : "warn", value: alertsOn() ? "On" : "Off", detail: alertsOn() ? "Emergencies ring the on-call person." : "Emergencies are recorded, but nobody's phone rings." }
        : { name: "On-call phone", level: "none", value: "Not set up", detail: "No agent here calls the on-call person." },
      { name: "Errors this week", level: bad ? "warn" : n ? "good" : "none", value: bad ? `${bad} ${bad === 1 ? "call" : "calls"}` : n ? "None" : "No calls yet", detail: "Real calls where one of our steps failed." },
      { name: "Reply speed", level: !sp?.mid ? "none" : sp.mid > SLOW_MS ? "warn" : "good", value: sp?.mid ? `${(sp.mid / 1000).toFixed(2)}s` : "No data", detail: sp?.mid ? `Typical of ${sp.n} replies, our code only. Over ${SLOW_MS / 1000}s is a warning.` : "Measured once real calls come in." },
    ];
    if (mine.some((g) => g.id === TESTED_AGENT)) {
      const r = saved.results as { pass: boolean }[], pass = r.filter((x) => x.pass).length;
      checks.push({ name: "Practice callers", level: pass === r.length ? "good" : "warn", value: `${pass} of ${r.length} passed`, detail: "Last full run, by text, not by phone." });
    } else checks.push({ name: "Practice callers", level: "none", value: "Never run", detail: "No practice callers exist for this account." });

    const problems = checks.filter((c) => c.level === "bad"), warns = checks.filter((c) => c.level === "warn");
    const level: Level = !line ? "none" : problems.length ? "bad" : warns.length ? "warn" : "good";
    const headline = !line ? "Not live yet" : problems.length ? "Needs attention now" : warns.length ? `Live, ${warns.length} ${warns.length === 1 ? "thing" : "things"} to check` : "Healthy";
    return { id: a.id, name: a.name, note: a.note, agents: mine, level, headline, checks, calls: n, booked: of(calls, a.id)?.booked ?? 0, openAlerts: open, lastCall: last, mid: sp?.mid ?? null, replies: sp?.n ?? 0 };
  });
}
export const getAccount = async (id: string) => (await getAccounts()).find((a) => a.id === id);
