/** Creates the tables and fills them with made-up Summit Air data. Safe to run again. */
import { config } from "dotenv";
config({ path: ".env.local", quiet: true });
import { neon } from "@neondatabase/serverless";
import { readFileSync } from "node:fs";
const db = neon(process.env.DATABASE_URL!);
const DAYS = 10;

async function main() {
  for (const stmt of readFileSync("db/schema.sql", "utf8").replace(/--.*$/gm, "").split(";").map((s) => s.trim()).filter(Boolean))
    await db.query(stmt);

  // Made-up people. 555-01xx numbers are reserved for fiction.
  const customers = [
    ["c1", "Maria", "Alvarez", "9175550101", "214 Ocean Avenue", "3B", "Brooklyn", "11225"],
    ["c2", "James", "Chen", "7185550102", "88-12 Elmhurst Avenue", null, "Queens", "11373"],
    ["c3", "Ruth", "Goldberg", "2125550103", "320 West 86th Street", "9A", "Manhattan", "10024"],
    ["c4", "David", "Kim", "7185550104", "41-05 Bell Boulevard", null, "Queens", "11361"],
    ["c5", "Aisha", "Johnson", "3475550105", "512 Macon Street", null, "Brooklyn", "11233"],
    ["c6", "Tom", "Walsh", "6465550106", "147 East 3rd Street", "2", "Manhattan", "10009"],
    // Two people with the same name, on purpose.
    ["c7", "Maria", "Alvarez", "9295550107", "60-21 Catalpa Avenue", null, "Queens", "11385"],
    ["c8", "Priya", "Patel", "9175550108", "1180 East 24th Street", null, "Brooklyn", "11210"],
  ];
  for (const c of customers)
    await db.query(`insert into servicetitan.customers (id,first_name,last_name,phone,street,unit,borough,zip) values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict (id) do nothing`, c);
  for (const [id, notes] of [["c1", "Buzzer 3B. No pets."], ["c2", "Side gate on the left. Friendly dog."], ["c3", "Doorman, ask for Ruth. No pets."], ["c4", "Front door. One cat."], ["c5", "Ring the top bell. No pets."], ["c8", "Side door by the driveway. Small friendly dog."]])
    await db.query(`update servicetitan.customers set access_notes = $2 where id = $1 and access_notes is null`, [id, notes]);
  for (const m of [["m1", "c1", "Summit Care", "2027-08-31"], ["m2", "c3", "Summit Care", "2027-03-15"], ["m3", "c5", "Summit Care", "2027-05-01"], ["m4", "c8", "Summit Care", "2027-11-20"], ["m5", "c4", "Summit Care", "2026-06-30"] /* expired */])
    await db.query(`insert into servicetitan.memberships (id,customer_id,plan,expires_on) values ($1,$2,$3,$4) on conflict (id) do nothing`, m);
  for (const v of [["p1","c1","2026-10-14","yearly boiler tune-up","gas boiler","Luis R."],["p2","c1","2025-12-20","replaced a boiler pump","gas boiler","Luis R."],["p3","c3","2026-11-18","fixed a noisy furnace","gas furnace","Dana P."],["p4","c5","2026-04-30","AC tune-up","central AC and gas furnace","Luis R."],["p5","c8","2026-11-24","no-heat repair","gas furnace","Kevin M."]])
    await db.query(`insert into servicetitan.past_visits (id,customer_id,visited_on,work,system,technician) values ($1,$2,$3,$4,$5,$6) on conflict (id) do nothing`, v);
  const techs: [string, string, string[], boolean][] = [
    ["t1", "Luis R.", ["Brooklyn"], false], ["t2", "Dana P.", ["Manhattan"], false], ["t3", "Sam O.", ["Queens"], false],
    ["t4", "Kevin M.", ["Brooklyn", "Manhattan"], false], ["t5", "On-call tech", ["Brooklyn", "Manhattan", "Queens"], true]];
  for (const t of techs)
    await db.query(`insert into servicetitan.technicians (id,name,boroughs,on_call) values ($1,$2,$3,$4) on conflict (id) do nothing`, t);

  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" });
  let slots = 0;
  for (let d = 0; d < DAYS; d++) {
    const date = day.format(new Date(Date.now() + d * 86_400_000));
    const full = d === 4; // one completely full day, on purpose
    const sunday = new Date(`${date}T12:00:00Z`).getUTCDay() === 0;
    for (const [id, , , onCall] of techs) {
      const hours = onCall ? [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22] : sunday ? [] : [8, 10, 12, 14, 16];
      for (const h of hours) {
        // Roughly a third of normal times are already taken, like a real schedule.
        const taken = !onCall && (full || (h * 7 + d * 5 + id.charCodeAt(1)) % 3 === 0);
        await db.query(
          `insert into servicetitan.time_slots (id,technician_id,starts_at,ends_at,priority_only,status)
           values ($1,$2,($3::timestamp at time zone 'America/New_York'),($3::timestamp at time zone 'America/New_York') + interval '2 hours',$4,$5) on conflict do nothing`,
          [`${id}-${date}-${String(h).padStart(2, "0")}`, id, `${date} ${String(h).padStart(2, "0")}:00`, onCall, taken ? "booked" : "open"]);
        slots++;
      }
    }
  }
  // Practice callers get their own technicians, so many can run at once without taking real times.
  await db.query(`insert into servicetitan.technicians (id,name,boroughs,on_call)
    select 'x' || k || lpad(n::text,2,'0'), 'Practice', case k when 'm' then '{Manhattan}' when 'b' then '{Brooklyn}' when 'q' then '{Queens}' else '{Manhattan,Brooklyn,Queens}' end::text[], k = 'o'
    from unnest(array['m','b','q','o']) k, generate_series(1,8) n on conflict (id) do nothing`);
  await db.query(`insert into servicetitan.time_slots (id,technician_id,starts_at,ends_at,priority_only)
    select t.id || '-' || to_char(d,'YYYY-MM-DD') || '-' || lpad(h::text,2,'0'), t.id, (d + make_interval(hours => h)) at time zone 'America/New_York', (d + make_interval(hours => h + 2)) at time zone 'America/New_York', t.on_call
    from servicetitan.technicians t, generate_series((now() at time zone 'America/New_York')::date::timestamp, ((now() at time zone 'America/New_York')::date + 9)::timestamp, '1 day') d, generate_series(0,22,2) h
    where t.id like 'x%' and (t.on_call or h between 8 and 16) on conflict do nothing`);
  await db.query(`insert into dashboard.accounts (id,name,note) values ('summit-air','Summit Air','Fictional customer. Residential HVAC, 40 technicians.') on conflict do nothing`);
  await db.query(`insert into dashboard.agents (id,account_id,name,phone,model) values ('summit-phone','summit-air','Inbound phone agent','+13092375967','openai/gpt-4.1') on conflict do nothing`);
  console.log("customers", customers.length, "slots written", slots);
  console.log(await db.query(`select status, priority_only, count(*)::int from servicetitan.time_slots group by 1,2 order by 1,2`));
}
main().catch((e) => { console.error(e.message); process.exit(1); });
