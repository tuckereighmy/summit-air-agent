import { config } from "dotenv"; config({ path: ".env.local", quiet: true });
import { sql } from "../lib/db";
(async () => {
  const calls = await sql`select * from dashboard.calls where source = 'phone' order by started_at`;
  for (const c of calls) {
    console.log(`\n===== ${c.id} ${new Date(c.started_at).toLocaleTimeString()} outcome=${c.outcome} urgency=${c.urgency} (${c.urgency_reason}) end=${c.end_reason} ended=${!!c.ended_at} callerId=${c.caller_id ? "***" + c.caller_id.slice(-4) : null}`);
    for (const s of await sql`select * from dashboard.call_steps where call_id = ${c.id} order by turn, id`) {
      const d = s.data;
      if (s.kind === "heard") console.log(`${s.turn} HEARD  ${d.text}`);
      else if (s.kind === "said") console.log(`${s.turn} SAID   ${d.text}`);
      else if (s.kind === "tool") console.log(`${s.turn}   tool ${d.name} ${JSON.stringify(d.args)} -> ${JSON.stringify(d.result ?? d.failed)}`.slice(0, 420));
      else if (s.kind === "timing") console.log(`${s.turn}   time ${JSON.stringify(d)}`);
      else if (s.kind !== "notes") console.log(`${s.turn}   ${s.kind} ${JSON.stringify(d)}`.slice(0, 250));
    }
  }
  console.log("\nalerts", JSON.stringify(await sql`select l.kind,l.status,l.summary from dashboard.alerts l join dashboard.calls c on c.id=l.call_id where c.source='phone'`));
  console.log("visits", JSON.stringify(await sql`select id,name,street,unit,zip,urgency,issue_type,member_status from servicetitan.visits where call_id not like 'test-%'`));
})();
