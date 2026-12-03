/** Prints every step of a call. npx tsx scripts/show-calls.ts [part of the call id] */
import { config } from "dotenv"; config({ path: ".env.local", quiet: true });
import { sql } from "../lib/db";
(async () => {
  const like = `%${process.argv[2] ?? ""}%`;
  const calls = await sql`select * from dashboard.calls where id like ${like} order by started_at desc limit ${process.argv[2] ? 1 : 3}`;
  for (const c of calls) {
    console.log(`\n===== ${c.id} ${new Date(c.started_at).toLocaleTimeString()} outcome=${c.outcome} urgency=${c.urgency} end=${c.end_reason}`);
    for (const s of await sql`select * from dashboard.call_steps where call_id = ${c.id} order by turn, id`) {
      const d = s.data, t = new Date(s.created_at).toISOString().slice(17, 23);
      if (s.kind === "heard" || s.kind === "said") console.log(`${s.turn} ${t} ${s.kind.toUpperCase()} ${d.text}`);
      else if (s.kind === "tool") console.log(`${s.turn} ${t}   tool ${d.name} ${s.ms}ms ${JSON.stringify(d.args)} -> ${JSON.stringify(d.result ?? d.failed)}`.slice(0, 520));
      else if (s.kind !== "notes") console.log(`${s.turn} ${t}   ${s.kind} ${JSON.stringify(d)}`.slice(0, 200));
    }
  }
  process.exit(0);
})();
