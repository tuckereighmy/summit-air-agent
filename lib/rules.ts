/**
 * Summit Air's hard rules. Plain code with no AI in it, so each one can be
 * tested, explained to the customer, and trusted not to drift.
 */

// ── Danger: gas, carbon monoxide, fire ──────────────────────────────────

export type Danger = "gas" | "carbon_monoxide" | "fire";

const GAS = [
  /\b(smell|smells|smelling|smelled|smelt|odor|whiff|reek|reeks|stink|stinks)\b[^.?!]{0,40}\b(gas|propane|rotten eggs?|sulfur|sulphur)\b/i,
  /\b(gas|propane|rotten eggs?|rotten egg|sulfur|sulphur)\b[^.?!]{0,25}\b(smell|smells|smelling|odor|stink|stinks)\b/i,
  /\bgas (is )?(leak|leaks|leaking|coming out|hissing)\b/i,
  /\bleaking gas\b/i,
  /\b(smells?|stinks?) (like|of)\b[^.?!]{0,15}\b(egg|eggs)\b/i,
];
const CO = [
  /\b(carbon monoxide|co|c\.o\.)\b[^.?!]{0,30}\b(going off|went off|beeping|sounding|blaring|leak|leaking|poisoning)\b/i,
  /\b(alarm|detector)\b[^.?!]{0,20}\b(going off|went off|beeping|sounding|blaring)\b[^.?!]{0,20}\b(carbon monoxide|co)\b/i,
];
const FIRE = [
  /\b(on fire|caught fire|flames?|sparks?|sparking|smoke (is )?(coming|pouring)|smoking furnace|electrical fire)\b/i,
  /\b(smell|smells|smelling)\b[^.?!]{0,20}\b(burning|smoke)\b/i,
  /\b(furnace|unit|heater|boiler|ac|air conditioner)\b[^.?!]{0,20}\bsmoking\b/i,
];
const DENIAL =
  /\b(no|not|don'?t|doesn'?t|didn'?t|isn'?t|never|without|any|haven'?t)\b[^.?!,;]{0,28}\b(smell|smells|smelling|odor|gas|leak|carbon monoxide|smoke|fire|flames?|sparks?|burning|alarm|detector)/i;
const YES =
  /^\s*(uh[, ]*|um[, ]*|well[, ]*|oh[, ]*)?(yes|yeah|yep|yup|ya|i do|i think so|a little|kind of|kinda|maybe|actually yes|sort of|it does|there is|i can)\b/i;
const ASKED_GAS = /\b(smell|odor)\b[^.?!]{0,30}\b(gas|rotten eggs?)\b[^.]*\?/i;
const ASKED_CO = /\bcarbon monoxide\b[^.]*\?/i;

/**
 * Reads what the caller just said, plus the agent's last question, so that a
 * bare "yeah, a little" after "do you smell gas?" still counts.
 */
export function detectDanger(said: string, lastAgentLine = ""): Danger | null {
  // Judge each clause alone: "no gas smell, but the unit is smoking".
  const clauses = said.split(/[.?!;]|,?\s+\bbut\b\s+|,?\s+\bthough\b\s+/i);
  for (const clause of clauses) {
    if (!clause || DENIAL.test(clause)) continue;
    if (GAS.some((r) => r.test(clause))) return "gas";
    if (CO.some((r) => r.test(clause))) return "carbon_monoxide";
    if (FIRE.some((r) => r.test(clause))) return "fire";
  }
  if (YES.test(said)) {
    if (ASKED_GAS.test(lastAgentLine)) return "gas";
    if (ASKED_CO.test(lastAgentLine)) return "carbon_monoxide";
  }
  return null;
}

/** Said word for word. The AI never rewrites safety steps. */
export const DANGER_SCRIPT: Record<Danger, string> = {
  gas: "Okay, stop for a second. Please get everyone out of the house right now. Don't touch any switches, and don't use your phone until you're outside. Once you're away from the house, call nine one one. Are you able to get out now?",
  carbon_monoxide:
    "Okay, stop for a second. Please get everyone outside into fresh air right now, and don't go back in. Once you're outside, call nine one one, and tell them if anyone feels dizzy, sick or has a headache. Are you able to get out now?",
  fire: "Okay, stop for a second. Please get everyone out of the house right now and call nine one one from outside. Don't try to turn the system off. Are you able to get out now?",
};

// ── Urgency ─────────────────────────────────────────────────────────────

export const ISSUE_TYPES = [
  "no_heat", "no_ac", "weak_heat", "weak_ac", "water_leak", "noise",
  "thermostat", "maintenance", "other",
] as const;
export type IssueType = (typeof ISSUE_TYPES)[number];
export type Urgency = "danger" | "priority" | "standard" | "maintenance";

/** Assumption: winter is November through March. One line to change. */
export function isWinter(now: Date) {
  const month = Number(
    new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "numeric" }).format(now)
  );
  return month >= 11 || month <= 3;
}

export function rateUrgency(input: {
  danger?: Danger | null; issue?: IssueType | null; vulnerable?: boolean | null; now: Date;
}): { urgency: Urgency; reason: string } {
  const { danger, issue, vulnerable, now } = input;
  if (danger) return { urgency: "danger", reason: `Caller described ${danger.replace("_", " ")}` };
  if (issue === "no_heat" && vulnerable)
    return { urgency: "priority", reason: "No heat with an elderly, medically at-risk or very young person at home" };
  if (issue === "no_heat" && isWinter(now)) return { urgency: "priority", reason: "No heat in winter" };
  if (issue === "no_ac" && vulnerable)
    return { urgency: "priority", reason: "No AC with an elderly, medically at-risk or very young person at home" };
  if (issue === "maintenance") return { urgency: "maintenance", reason: "Routine maintenance" };
  return { urgency: "standard", reason: "Repair, nobody reported at risk" };
}

// ── Service area (assumption: Manhattan, Brooklyn, Queens) ──────────────

export type Area = { status: "in"; borough: "Manhattan" | "Brooklyn" | "Queens" } | { status: "out" | "check" | "bad_zip"; borough?: undefined };

// ZIPs that straddle a county line. A person confirms these.
const BORDER = new Set(["10463", "11001", "11040"]);

export function serviceArea(zip: string): Area {
  const z = zip.replace(/\D/g, "");
  if (z.length !== 5) return { status: "bad_zip" };
  if (BORDER.has(z)) return { status: "check" };
  const p = z.slice(0, 3);
  if (p === "100" || p === "101" || p === "102") return { status: "in", borough: "Manhattan" };
  if (p === "112") return { status: "in", borough: "Brooklyn" };
  if (p === "111" || p === "113" || p === "114" || p === "116" || z === "11004" || z === "11005")
    return { status: "in", borough: "Queens" };
  return { status: "out" };
}

export function phoneDigits(value?: string | null) {
  const d = (value ?? "").replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  return d.length === 10 ? d : null;
}
