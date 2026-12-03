/**
 * Summit Air's hard rules. Plain code with no AI in it, so each one can be
 * tested, explained to the customer, and trusted not to drift.
 */

// ── Danger: gas, carbon monoxide, fire ──────────────────────────────────

export type Danger = "gas" | "carbon_monoxide" | "fire";

const SMELL = "(?:smell(?:s|ed|ing|y)?|odou?r|whiff|reek(?:s|ing)?|stink(?:s|ing|y)?|stench|scent)";
// "gas furnace" or "gas bill" is equipment, not a danger. Plain "gas" is.
const GASWORD = "(?:gassy|propane|natural gas|rotten eggs?|sulfur|sulphur|gas(?!\\s+(?:furnace|boiler|bill|company|heat|heater|heating|stove|range|unit|system|fireplace|station|water|dryer|log|logs)\\b))";
const ALARMING = "(?:going off|went off|goes off|beep\\w*|chirp\\w*|ringing|sounding|blaring|screaming|alarming|leak\\w*|poison\\w*|high|levels?|reading|reads|showing|shows|tripped|triggered|detected)";
const re = (t: string) => new RegExp(t, "gi");

const PATTERNS: [Danger, RegExp][] = [
  ["gas", re(`\\b${SMELL}\\b[^.?!]{0,45}?\\b${GASWORD}\\b`)],
  ["gas", re(`\\b${GASWORD}\\b[^.?!]{0,25}?\\b${SMELL}\\b`)],
  ["gas", re(`\\b${SMELL}\\s+(?:like|of)\\b[^.?!]{0,15}?\\beggs?\\b`)],
  ["gas", re("\\bgas (?:is |was |keeps )?(?:leak\\w*|coming out|hissing|escaping)\\b|\\bleaking gas\\b|\\bleak of gas\\b")],
  ["gas", re("\\bgas (?:line|pipe|meter|valve)\\b[^.?!]{0,30}?\\b(?:leak\\w*|hissing|broke\\w*|burst|ruptured?|smell\\w*)\\b")],
  ["carbon_monoxide", re(`\\bcarbon monoxide\\b[^.?!]{0,70}?\\b${ALARMING}\\b`)],
  ["carbon_monoxide", re(`\\b(?:alarm|detector)\\b[^.?!]{0,25}?\\b${ALARMING}\\b[^.?!]{0,25}?\\bcarbon monoxide\\b`)],
  ["fire", re("\\b(?:on fire|caught fire|catching fire|electrical fire)\\b")],
  ["fire", re("\\b(?:there'?s|there is|there are|i see|we see|seeing|have|got|smell|smells like|smelling)\\s+(?:a |an |some |like |little |small |bit of )*(?:fire|smoke|flames)\\b(?! (?:alarm|detector|place|escape|extinguisher))")],
  ["fire", re("\\bflames? (?:are |is )?(?:coming|shooting|outside|out of|everywhere|spreading)\\b")],
  ["fire", re("\\bsparks? (?:are |is )?(?:coming|flying|shooting)\\b")],
  ["fire", re("\\bsmoke (?:is |was )?(?:coming|pouring|filling|billowing|everywhere|in the|in my)\\b")],
  ["fire", re("\\bsmoke (?:alarm|detector)\\b[^.?!]{0,25}?\\b(?:going off|went off|sounding|blaring)\\b")],
  ["fire", re("\\b(?:furnace|unit|heater|boiler|ac|air conditioner|heat pump|thermostat|panel|outlet|wires?|motor|blower|it|it's)\\b[^.?!]{0,20}?\\b(?:smoking|sparking)\\b")],
  ["fire", re(`\\b(?:burning|burnt|melting)\\s+(?:plastic|rubber|wires?|wiring|electrical|electric)\\b|\\b${SMELL}\\b[^.?!]{0,25}?\\b(?:electrical burning|burning electrical)\\b|\\belectrical burning\\b`)],
];

// Spanish. "\\b" doesn't work next to accents, so these use plain spaces.
const ES_DANGER: [Danger, RegExp][] = [
  ["gas", /(?:huele|huelo|olor|oler|apesta)[^.?!]{0,30}(?:gas|huevos? podridos?|azufre)|(?:fuga|escape) de gas|(?:gas)[^.?!]{0,15}(?:huele|se escapa|se está escapando)/i],
  ["carbon_monoxide", /mon[oó]xido[^.?!]{0,60}(?:son|alarma|pita|pitando|sonando|intoxic)|alarma[^.?!]{0,25}mon[oó]xido/i],
  ["fire", /hay (?:mucho |un )?(?:humo|fuego|incendio|llamas)|sale (?:mucho )?(?:humo|fuego)|se est[aá] quemando|est[aá] en llamas|veo (?:humo|fuego|llamas)/i],
];
const ES_DENIED = /\bno (?:me |le |se )?(?:huele|huelo|hay|veo|sale|siento)\b|\bsin olor\b/i;

const NEG = "(?:no|not|never|nothing|nobody|none|without|don'?t|doesn'?t|didn'?t|isn'?t|aren'?t|wasn'?t|weren'?t|can'?t|cannot|couldn'?t|haven'?t|hasn'?t|won'?t)";
// Words allowed between the "no" and the danger: "don't really smell any gas".
const SOFT = "(?:\\s+(?:any|a|an|the|really|even|see|seeing|smell|smelling|notice|noticing|hear|hearing|been|like|of|there|is|think|i|we|actually|currently))*";
const DENIED_BEFORE = new RegExp(`\\b${NEG}${SOFT}\\s*$`, "i");
const DENIED_INSIDE = new RegExp(`\\b${NEG}(?:\\s+(?:any|a|the|really|like|of|even|been|currently|even))*\\s+(?:${GASWORD}|${SMELL}|${ALARMING}|smoking|sparking|fire|smoke|flames)\\s*$`, "i");
const BOUNDARY = /[.?!;,]|\b(?:and|but|so|because|though|although|however|then|plus|also)\b/gi;
const OLD_NEWS = /\b(?:had|was|used to)\b[^.?!]*\b(?:last (?:year|month|winter|summer|spring|fall)|(?:years?|months?) ago|(?:was|got|been|already) (?:fixed|repaired|taken care of))\b/i;
// "No I smell gas": the "no" answers a question. It doesn't cancel what comes after it.
const ANSWER_NO = /^\s*(?:oh |uh |um |well )*(?:no|nope|nah)\s+(?=(?:i|i'm|we|we're|it|it's|there|there's)\b)/i;
const PAST = /\b(?:had|was|were|used to)\b/i;
// "A gas leak last year" is old even when speech-to-text drops the "had". "Since last year" or "again" means it's happening now.
const LONG_AGO = /\b(?:last (?:year|month|winter|summer|spring|fall)|(?:years?|months?) ago)\b/i;
const ONGOING = /\b(?:since|still|again|started|starting|began|keeps?|has been|have been|now)\b/i;
const ANY_NO = /\b(?:no|nope|nah|not|nothing|don'?t|doesn'?t|isn'?t|never)\b/i;
const YES = /^\s*(?:uh[, ]*|um[, ]*|well[, ]*|oh[, ]*)*(?:yes|yeah|yep|yup|ya|i do|i think so|a little|a bit|kind of|kinda|maybe|sort of|it does|there is|i can|slightly|faintly)\b/i;
const ASKED_GAS = new RegExp(`\\b${SMELL}\\b[^.?!]{0,40}\\b(?:gas|rotten eggs?)\\b[^.]*\\?|\\bgas\\b[^.?!]{0,20}\\bsmell\\b[^.]*\\?`, "i");
const ASKED_CO = /\bcarbon monoxide\b[^.?!]*\b(?:going off|beeping|sounding|alarm)\b[^.]*\?/i;
const ASKED_FIRE = /\b(?:smoke|flames?|sparks?|fire)\b[^.]*\?/i;

/**
 * Reads what the caller just said, plus the agent's last question, so a bare
 * "yeah, a little" after "do you smell gas?" still counts. A "no" only cancels
 * the danger it's attached to: "no heat and I smell gas" is still danger.
 */
export function detectDanger(said: string, lastAgentLine = ""): Danger | null {
  // Speech-to-text writes carbon monoxide many ways. Leave "co-op" alone.
  const text = said.replace(/[’]/g, "'").replace(/\bc\.\s?o\.?(?=[\s,]|$)/gi, "carbon monoxide").replace(/\bc o\b(?=\s+(?:alarm|detector|monitor|sensor))/gi, "carbon monoxide").replace(/\bco2?\b(?![- ]?(?:op|ops|worker|workers|owner|tenant|pay|signer)\b)/gi, "carbon monoxide");
  for (const sentence of text.split(/[.?!]+/)) {
    const old = OLD_NEWS.test(sentence);
    for (const [kind, pattern] of PATTERNS) {
      for (const m of sentence.matchAll(pattern)) {
        const before = sentence.slice(0, m.index);
        const cut = [...before.matchAll(BOUNDARY)].at(-1);
        const nearby = (cut ? before.slice(cut.index + cut[0].length) : before).replace(ANSWER_NO, "");
        if (DENIED_BEFORE.test(nearby) || DENIED_INSIDE.test(m[0])) continue;
        // Old news only covers its own part of the sentence: "we had a leak last year, and now I smell gas" is still danger.
        const rest = sentence.slice(m.index + m[0].length), end = rest.search(new RegExp(BOUNDARY.source, "i"));
        const clause = nearby + m[0] + (end < 0 ? rest : rest.slice(0, end));
        if (!ONGOING.test(clause) && (LONG_AGO.test(clause) || (old && PAST.test(clause)))) continue;
        // A furnace's own flame or spark is how it lights.
        if (kind === "fire" && /\b(?:pilot|burner|igniter|ignitor|flame sensor)\b/i.test(sentence) && !/\b(?:smoke|on fire|shooting|outside|spreading)\b/i.test(sentence)) continue;
        return kind;
      }
    }
  }
  for (const clause of said.split(/[.?!,;]|\s(?:y|pero|porque)\s/i)) for (const [kind, pattern] of ES_DANGER) if (pattern.test(clause) && !ES_DENIED.test(clause)) return kind;
  if (YES.test(text) && !ANY_NO.test(text)) {
    if (ASKED_GAS.test(lastAgentLine)) return "gas";
    if (ASKED_CO.test(lastAgentLine)) return "carbon_monoxide";
    if (ASKED_FIRE.test(lastAgentLine)) return "fire";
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

/** Needs a fluent speaker's review before real customers hear it. */
export const DANGER_SCRIPT_ES: Record<Danger, string> = {
  gas: "Espere un momento. Por favor, saque a todos de la casa ahora mismo. No toque ningún interruptor, y no use el teléfono hasta estar afuera. Cuando esté lejos de la casa, llame al nueve once. ¿Puede salir ahora?",
  carbon_monoxide: "Espere un momento. Por favor, salgan todos al aire libre ahora mismo, y no vuelvan a entrar. Cuando esté afuera, llame al nueve once, y dígales si alguien está mareado o enfermo. ¿Puede salir ahora?",
  fire: "Espere un momento. Por favor, saque a todos de la casa ahora mismo, y llame al nueve once desde afuera. No intente apagar el sistema. ¿Puede salir ahora?",
};
export const ALL_SAFETY_SCRIPTS = [...Object.values(DANGER_SCRIPT), ...Object.values(DANGER_SCRIPT_ES)];
/** Which danger a spoken script was about, if this line is one. */
export const scriptKind = (line: string) => ([DANGER_SCRIPT, DANGER_SCRIPT_ES].flatMap((set) => Object.entries(set)) as [Danger, string][]).find(([, s]) => line.includes(s.slice(0, 60)))?.[0] ?? null;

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

/** Assumption: hot months are May through September. */
export function isSummer(now: Date) {
  const month = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "numeric" }).format(now));
  return month >= 5 && month <= 9;
}

/** "My AC's out" in December often means the heat. Returns what to double-check, if anything. */
export function seasonMismatch(issue: string | null | undefined, now: Date): "cooling_in_winter" | "heating_in_summer" | null {
  if ((issue === "no_ac" || issue === "weak_ac") && isWinter(now)) return "cooling_in_winter";
  if ((issue === "no_heat" || issue === "weak_heat") && isSummer(now)) return "heating_in_summer";
  return null;
}

export function rateUrgency(input: {
  danger?: Danger | null; issue?: IssueType | null; vulnerable?: boolean | null; now: Date;
}): { urgency: Urgency; reason: string } {
  const { danger, issue, vulnerable, now } = input;
  const who = "with an elderly, medically at-risk or very young person at home";
  if (danger) return { urgency: "danger", reason: `Caller described ${danger.replace("_", " ")}` };
  if (issue === "no_heat" && vulnerable) return { urgency: "priority", reason: `No heat ${who}` };
  if (issue === "weak_heat" && vulnerable && isWinter(now)) return { urgency: "priority", reason: `Barely any heat in winter ${who}` };
  if (issue === "no_heat" && isWinter(now)) return { urgency: "priority", reason: "No heat in winter" };
  if (issue === "no_ac" && vulnerable) return { urgency: "priority", reason: `No AC ${who}` };
  if (issue === "weak_ac" && vulnerable && isSummer(now)) return { urgency: "priority", reason: `Barely any AC in summer ${who}` };
  if (issue === "maintenance") return { urgency: "maintenance", reason: "Routine maintenance" };
  return { urgency: "standard", reason: "A repair that doesn't meet the priority rules" };
}

/** Did the caller clearly agree? "Yes, but change the time" is not a yes. */
export function clearYes(said: string) {
  const t = said.toLowerCase().replace(/[’]/g, "'");
  const yes = /\b(yes|yeah|yep|yup|yea|correct|right|perfect|sure|okay|ok|absolutely|great|good|fine|works|exactly|alright|mm+[- ]?hm+|mhm|uh[- ]?huh|you got it|that's it|please do|sounds)\b/.test(t);
  const no = /\b(no|nope|nah|not|wrong|wait|hold on|hang on|actually|but|change|instead|different|except|can we|could we|can you|could you|rather|isn't|don't|what|which|how)\b/.test(t.replace(/\bno (problem|worries)\b/g, "").replace(/\bwhy not\b/g, ""));
  return yes && !no;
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

/**
 * The ZIP in what the caller just said, if there is one. A five-digit number
 * before a street name is a house number, so it only counts at the end of a
 * phrase or next to the word "zip".
 */
export function heardZip(said: string): string | null {
  const t = unsayDigits(said).replace(/\b\d(?:[ ,-]+\d){4}\b/g, (run) => run.replace(/\D/g, ""));
  if (/\b(house|building|street) number\b/i.test(t) && !/\bzip\b/i.test(t)) return null;
  const found = [...t.matchAll(/(?<![\d-])(\d{5})(?![\d-])(?=\s*(?:[.,!?;]|$|is (?:my|the|our) (?:zip|area code)|zip\b|area code\b|postal code\b))/gi)];
  return found.at(-1)?.[1] ?? t.match(/\b(?:zip|area code|postal code)(?: code)?(?: is|'s|:)?\s+(\d{5})(?!\d)/i)?.[1] ?? null;
}

export function phoneDigits(value?: string | null) {
  const d = (value ?? "").replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  return d.length === 10 ? d : null;
}

// ── Speaking numbers ────────────────────────────────────────────────────

const WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
export const sayDigits = (digits: string) => digits.replace(/\D/g, "").split("").map((d) => WORDS[Number(d)]).join(" ");
/** "ending in two three five one" back to "ending in 2351", so code can check what was said. */
export const unsayDigits = (text: string) => text.toLowerCase().replace(/\b(?:zero|one|two|three|four|five|six|seven|eight|nine)(?:[ ,-]+(?:zero|one|two|three|four|five|six|seven|eight|nine)){2,}\b/g, (run) => run.split(/[ ,-]+/).map((w) => WORDS.indexOf(w)).join(""));

/**
 * Makes the voice read phone numbers, ZIPs and "ending in" digits one at a
 * time. House numbers are left alone. Works on a stream, one word at a time.
 */
export function digitSpeaker(emit: (t: string) => void) {
  let held = "", recent = "";
  const word = (w: string) => {
    const m = w.match(/^(\(?)([\d().-]+?)([.,?!;:]*)$/);
    const digits = m?.[2].replace(/\D/g, "") ?? "";
    const afterEnding = /\b(ending|ends|end)\s+(in|with)\s*$/i.test(recent);
    const spoken = m && ((afterEnding && digits.length >= 2) || digits.length === 10 || digits.length === 11 || (digits.length === 5 && /^\d{5}$/.test(m[2]))) ? sayDigits(digits) + m[3] : w;
    recent = `${recent} ${w}`.slice(-40);
    return spoken;
  };
  const drain = (final: boolean) => {
    const parts = held.split(/(\s+)/);
    held = final ? "" : parts.pop() ?? "";
    let out = "";
    for (const x of parts) out += /^\s*$/.test(x) ? x : word(x);
    if (out) emit(out);
  };
  return { push: (t: string) => { held += t; drain(false); }, flush: () => drain(true) };
}
