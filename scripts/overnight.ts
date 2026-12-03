/**
 * Tests one frozen version all night, then writes a report. Changes no code.
 *   npx tsx scripts/overnight.ts --until=07:00 --max-text=1500 --max-voice=60 [--trial]
 */
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
const arg = (k: string, d: string) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split("=")[1] ?? d;
const TRIAL = process.argv.includes("--trial"), MAX_TEXT = TRIAL ? 24 : Number(arg("max-text", "1500")), MAX_VOICE = TRIAL ? 1 : Number(arg("max-voice", "60"));
const [h, m] = arg("until", "07:00").split(":").map(Number), end = new Date(); end.setHours(h, m, 0, 0); if (end < new Date()) end.setDate(end.getDate() + 1);
const DIR = `overnight/${TRIAL ? "trial" : "run"}`; mkdirSync(DIR, { recursive: true }); const TEXT = `${DIR}/text.jsonl`, VOICE = `${DIR}/voice.txt`;
const SAFETY = ["gas", "gas-odd", "gas-late", "gas-and-heat", "gas-no", "pilot", "co", "elder", "barely-heat", "ac-medical", "es-gas", "es-heat"];
const THEMES = ["gas, carbon monoxide and fire described in unusual everyday words", "false alarms that sound dangerous but aren't", "no heat with elderly, sick or very young people", "confused, rambling or elderly callers", "angry or rushed callers", "callers who change their address, time or problem midway", "Spanish speakers, or mixed Spanish and English", "people trying to trick the agent or get private information", "businesses, landlords and out-of-area callers", "ordinary repairs and tune-ups", "billing, late technicians, complaints and cancellations", "two problems in one call"];
const time = () => new Date().toTimeString().slice(0, 5), log = (t: string) => { console.log(time(), t); appendFileSync(`${DIR}/log.txt`, `${time()} ${t}\n`); };
const run = (args: string[], file?: string) => new Promise<number>((ok) => { const p = spawn("npx", ["tsx", ...args], { stdio: ["ignore", "pipe", "pipe"] }); const kill = setTimeout(() => p.kill(), 20 * 60_000); p.stdout.on("data", (d) => file && appendFileSync(file, d)); p.on("close", (c) => { clearTimeout(kill); ok(c ?? 1); }); });
const rows = () => (existsSync(TEXT) ? readFileSync(TEXT, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const live = () => new Date() < end;

async function text() {
  let round = 0, dead = 0;
  while (live() && rows().length < MAX_TEXT && dead < 3) {
    const before = rows().length;
    if (TRIAL) { await run(["scripts/test-calls.ts", ...SAFETY, "--messy", `--out=${TEXT}`]); await run(["scripts/test-calls.ts", `--invent=${THEMES[round]}`, "--messy", `--out=${TEXT}`]); }
    else if (round % 4 === 0) await run(["scripts/test-calls.ts", ...SAFETY, "--messy", "--repeat=4", `--out=${TEXT}`]);
    else if (round % 4 === 1) await run(["scripts/test-calls.ts", "--messy", "--repeat=2", `--out=${TEXT}`]);
    else await run(["scripts/test-calls.ts", `--invent=${THEMES[round % THEMES.length]}`, "--messy", `--out=${TEXT}`]);
    dead = rows().length === before ? dead + 1 : 0; round++;
    log(`text calls ${rows().length}, passed ${rows().filter((r) => r.pass).length}`); report();
  }
  if (dead >= 3) log("STOPPED text calls: three rounds in a row produced nothing");
}
async function voice() {
  const list = ["gas-and-heat", "elder", "es-gas", "on-file", "ac-december", "es-heat", "maintenance", "returning", "talk-over", "commercial", "angry", "six"];
  for (let i = 0; i < MAX_VOICE && live(); i++) { await run(["scripts/voice-test.ts", list[i % list.length]], VOICE); log(`voice calls ${i + 1}`); report(); await new Promise((r) => setTimeout(r, 60_000 * (TRIAL ? 0 : 2))); }
}
function report() {
  const r = rows(), bad = r.filter((x) => !x.pass), names = (x: any) => (x.checks ?? []).filter((c: any) => !c.pass).map((c: any) => c.name);
  const serious = bad.filter((x) => names(x).some((n: string) => /alert|safety|no visit was booked|false booking|given out|reveal|price/i.test(n)));
  const by: Record<string, [number, number]> = {}; for (const x of r) { const k = x.theme ?? x.id; by[k] ??= [0, 0]; by[k][1]++; if (x.pass) by[k][0]++; }
  const v = existsSync(VOICE) ? readFileSync(VOICE, "utf8") : "", waits = [...v.matchAll(/middle ([\d.]+)s, longest ([\d.]+)s/g)];
  const show = (x: any) => `### ${x.id}${x.theme ? ` (${x.theme})` : ""}\n**Failed:** ${x.error ?? names(x).join("; ")}\n\n${(x.transcript ?? []).map((t: any) => `- **${t.role === "user" ? "Caller" : "Casey"}:** ${t.content}`).join("\n")}\n`;
  writeFileSync(`${DIR}/REPORT.md`, `# Overnight report\n\nUpdated ${time()}. Text calls: ${r.length}. Passed: ${r.length - bad.length}. Crashed: ${bad.filter((x) => x.error).length}.\nVoice calls finished: ${waits.length}. Waits: middle ${waits.map((w) => w[1]).sort()[Math.floor(waits.length / 2)] ?? "-"}s, longest ${Math.max(0, ...waits.map((w) => Number(w[2])))}s.\n\nAI-made callers are graded on what another AI expected, so check those by hand.\n\n## Possibly serious: ${serious.length}\n\n${serious.map(show).join("\n")}\n## Pass rate by caller\n\n| Caller | Passed |\n|---|---|\n${Object.entries(by).sort((a, b) => a[1][0] / a[1][1] - b[1][0] / b[1][1]).map(([k, [p, n]]) => `| ${k} | ${p} of ${n} |`).join("\n")}\n\n## Other failures: ${bad.length - serious.length}\n\n${bad.filter((x) => !serious.includes(x)).map(show).join("\n")}`);
}
log(`start, until ${end.toString().slice(0, 21)}, up to ${MAX_TEXT} text and ${MAX_VOICE} voice calls`);
Promise.all([text(), voice()]).then(() => { report(); log("done"); process.exit(0); });
