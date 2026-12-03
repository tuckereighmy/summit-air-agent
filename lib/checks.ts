/**
 * Checks on words, in plain code. They keep the AI honest: what it says has to
 * be true, and it can't fill in an answer it never asked for.
 */

// ── Silence notes ───────────────────────────────────────────────────────
/** Cartesia's silence prompts, not anything a caller said. */
export const isQuietNote = (t: string) => /do not mention this instruction/i.test(t) || /^the (user|caller) has gone quiet/i.test(t.trim());

// The AI often writes curly apostrophes. Straighten them before any check.
const plain = (t: string) => t.replace(/[’‘]/g, "'");

// ── Is what the AI said true? ───────────────────────────────────────────
const CLAIM = /\b(?:you're|you are|it's|it is|that's|that is|everything's|visit is|appointment is|you've got)\s+(?:now |all )?(?:all set|set|booked|scheduled|confirmed|on the schedule)\b|\bi(?:'ve| have) (?:booked|scheduled)\b|\bi(?:'ve| have) (?:got )?you (?:down|booked|scheduled|set|on the schedule)\b|\bi(?:'ll| will|'ve| have) (?:hold|held|reserved?|saved?|put a hold on)\b[^.?!]{0,20}\b(?:spot|time|slot|appointment)\b|\b(?:está|queda|quedó) (?:reservad|agendad|confirmad|programad)[oa]\b/i;
const NOT_CLAIM = /\b(?:not|isn't|aren't|once|before|until|if|when|can't|unable|no)\b[^.?!]{0,30}\b(?:booked|scheduled|confirmed|set|reservad[oa]|agendad[oa])\b/i;
export const claimsBooked = (t: string) => CLAIM.test(plain(t)) && !NOT_CLAIM.test(plain(t));
export const wantsChange = (t: string) => /\b(change|reschedul\w*|move it|move that|cancel\w*|different (?:day|time)|instead|another (?:day|time)|(?:day|hour|week) (?:later|earlier)|later (?:day|time)|earlier (?:day|time))\b/i.test(plain(t));
export const claimsChanged = (t: string) => /\bi(?:'ve| have|'ll| will) (?:now )?(?:moved?|chang\w+|reschedul\w+|switch\w*|cancel\w*)\b|\b(?:it's|that's|you're|visit is) (?:now )?(?:been )?(?:moved|changed|rescheduled|switched|cancell?ed)\b/i.test(plain(t));
export const promisesCallback = (t: string) => {
  // "The technician will call on the way" and "the office will confirm your account" aren't promises to call back.
  const rest = plain(t).replace(/[^.?!]*\b(?:technician|account|membership)\b[^.?!]*[.?!]?/gi, "");
  if (/\bi(?:'ll| will) (?:have|get|ask) (?:someone|somebody|the office|our office|a (?:person|manager|teammate|team member))\b[^.?!]{0,30}\b(?:call|reach|contact|follow)/i.test(rest)) return true;
  return /\b(?:the office|our office|someone|somebody|our team|the team|a team ?member|a teammate|one of (?:us|our \w+)|a person|a manager|we)(?:'ll| will)\b[^.?!]{0,40}\b(?:call you|give you a (?:call|ring)|call back|call to|reach out|follow up|get back to|be in touch|contact you|text you|confirm)\b/i.test(rest);
};
export const promisesNote = (t: string) => /\bi(?:'ll| will) (?:note|make a note|pass|let (?:them|the office))/i.test(plain(t));

/** On speakerphone, Cartesia sometimes hears the agent's own greeting as the caller. */
export const isEcho = (said: string, greetings: string | string[]) => {
  const words = (t: string) => plain(t).toLowerCase().replace(/[^a-z' ]/g, " ").split(/\s+/).filter(Boolean);
  const ours = new Set([greetings].flat().flatMap(words)), heard = words(said);
  // Every word is one of the greeting's own words: "Summit.", "Air, this is Casey.", "speaking with today".
  return heard.length >= 1 && heard.length <= 12 && heard.every((w) => ours.has(w));
};

/** The first name in the caller's answer to "who am I speaking with?". "Uh, Tucker, Amy." is Tucker. */
export function firstNameHeard(said: string): string | null {
  let t = plain(said).trim();
  const lead = /^(?:uh+|um+|er+|hi|hey|hello|yes|yeah|yep|sure|okay|ok|all right|alright|so|well|oh|it's|it is|this is|my name is|my name's|my first name is|i'm|i am|you're speaking with|speaking with|speaking|name's|the name is|you can call me|call me)\b[\s,.!]*/i;
  for (let i = 0; i < 6 && lead.test(t); i++) t = t.replace(lead, "");
  if (t.split(/\s+/).length > 5 || /\b(?:heat|heating|ac|air|furnace|boiler|schedule|appointment|checkup|problem|broken|leak|smell|gas|calling about|looking)\b/i.test(t)) return null;
  const name = t.match(/^([A-Z][a-z'-]{1,20})\b/)?.[1];
  return name && !/^(?:My|The|I|No|There|We|Our|Just|Is|It|A|An|What|Who|Why|Can|Do|You|Not|Thanks|Thank|Summit|Air|Casey|Calling|Speaking|Today|Sorry|Hello|Please)$/.test(name) ? name : null;
}

/** The question the agent has now asked twice in a row, if it has. */
export function repeatedQuestion(agentLines: string[]): string | null {
  const ask = (t: string) => plain(t).match(/[^.?!]*\?\s*$/)?.[0].trim() ?? "";
  const bag = (t: string) => new Set(t.toLowerCase().replace(/[^a-z ]/g, "").split(/\s+/).filter((w) => w.length > 2));
  const [a, b] = agentLines.slice(-2).map(ask);
  if (!a || !b) return null;
  const x = bag(a), y = bag(b), both = [...x].filter((w) => y.has(w)).length;
  return x.size >= 3 && both / Math.max(x.size, y.size) >= 0.6 ? b : null;
}

// ── Did it really ask? ──────────────────────────────────────────────────
const QUESTIONS: { need: string; asked: RegExp; offered: RegExp; when?: (c: AskContext) => boolean }[] = [
  { need: "whether it's a residential address or a business", asked: /\b(?:residential|residence|home|house|apartment)\b[^.?!]*\b(?:business|office|commercial)\b|\b(?:business|commercial)\b[^.?!]*\b(?:residential|residence|home)\b/i, offered: /\bresidential\b|\b(?:co-?op|condo)\b|\b(?:my|our|the|a|it's a|it's my) (?:own )?(?:home|house|apartment|condo|townhouse|brownstone)\b|\bat home\b/i },
  { need: "whether anyone is elderly, very young, or has a medical condition", asked: /\b(?:elderly|medical|young|older)\b/i, offered: /\b(?:elderly|medical|mother|father|mom|dad|grand\w+|baby|newborn|infant|years? old|copd|asthma|pregnant|healthy)\b/i, when: (c) => c.issue === "no_heat" || c.issue === "no_ac" },
  { need: "what kind of system it is", asked: /\b(?:kind|type) of\b[^.?!]{0,30}\b(?:system|furnace|boiler|unit|heat(?:ing)?|equipment)\b|\b(?:what|which)\b[^.?!]{0,30}\b(?:system|furnace|boiler|unit|equipment)\b|\b(?:furnace|boiler|heat pump|central air)\b[^.?!]{0,30}\bor\b/i, offered: /\b(?:furnace|boiler|heat pump|mini[- ]?split|central air|window unit|radiators?|steam|baseboard)\b/i, when: (c) => !c.systemOnFile },
  { need: "how the technician gets in, and any pets", asked: /\b(?:get(?:ting)? in|access|buzzer|gate|pets?|entry|doorman)\b/i, offered: /\b(?:buzzer|buzz|gate|doorman|dog|cat|pets?|ring|lockbox|access)\b/i },
  { need: "whether they're a member", asked: /\bmember(?:ship)?\b|\bused (?:us|summit)/i, offered: /\bmember(?:ship)?\b|\bused you\b|\bcustomer\b/i, when: (c) => !c.accountFound },
];
type AskContext = { agent: string; caller: string; issue: string; accountFound: boolean; systemOnFile?: boolean; access: string };

/** The AI can write "not sure" without asking. This checks the conversation itself. */
export function neverAsked(raw: AskContext): string[] {
  const c = { ...raw, agent: plain(raw.agent), caller: plain(raw.caller), access: plain(raw.access) };
  const missing = QUESTIONS.filter((q) => (!q.when || q.when(c)) && !q.asked.test(c.agent) && !q.offered.test(c.caller)).map((q) => q.need);
  const pet = `${c.access} ${c.caller}`;
  // "Who's the account under?" isn't the same as asking who's calling.
  if (/\bname on (?:the|your) account|account holder|account(?:'s| is)? under\b/i.test(`${c.agent} ${c.caller}`) && !/\b(?:your (?:own |first |last |full )?name|is that you|speaking with|who's calling)\b/i.test(c.agent) && !/\b(?:my name|i'm the account holder|that's me)\b/i.test(c.caller))
    missing.push("the caller's own name, because it may not be the name on the account");
  if (/\b(?:dog|pet|cat)\b/i.test(pet) && /\b(?:mean|aggressive|bites?|biting|attacks?|vicious|unfriendly|not friendly|guard dog)\b/i.test(pet) && !/\b(?:another room|put (?:him|her|it|them|the|your)|secure|crate|leash|keep (?:him|her|it|them|the|your)|contain|away)\b/i.test(c.agent))
    missing.push("that they'll keep the pet in another room during the visit");
  return missing;
}

// ── Spanish ─────────────────────────────────────────────────────────────
const ES = /\b(?:hola|gracias|buen[oa]s|español|calefacción|calefaccion|calefactor|aire acondicionado|no funciona|no sirve|necesito|tengo|está|estoy|quiero|ayuda|señora|señor|casa|frío|calor|habla|hablo|puede|pueden|porque|desde|ayer|mamá|abuela|huele|humo|fuego|dirección|teléfono|número|llamo|sí|por favor|mi nombre)\b/gi;
const EN = /\b(?:the|is|it's|my|and|i|i'm|you|your|no|yes|have|it|at|we|not|can|please|english|that's|on|in)\b/gi;
const count = (t: string, words: RegExp) => new Set((t.match(words) ?? []).map((x) => x.toLowerCase())).size;
/** Two Spanish words in a line that isn't mostly English, or a plain request for it. "Hola, yes my heat is out, gracias" isn't a switch. */
export const isSpanish = (t: string) => /\b(?:en español|habla(?:n|s)? español|speak spanish|in spanish|spanish speaker)\b/i.test(t) || (count(t, ES) >= 2 && count(t, EN) < 3);

/** Once someone speaks Spanish, stay there until they clearly speak English. */
export function inSpanish(callerLines: string[]) {
  let es = false;
  for (const t of callerLines) {
    if (isSpanish(t)) es = true;
    else if (es && count(t, EN) >= 3) es = false;
  }
  return es;
}

/** What the technician sees: the notes on file, plus what the caller said is new. */
export function withAccessOnFile(onFile: string | null | undefined, today: string) {
  if (!onFile) return today;
  const same = /^\W*(?:no|none|n\/a|same|unchanged|nothing|not? changed?|no changes?|same as (?:before|on file))\W*$/i.test(today) || /^(?:no change|nothing (?:has |'s )?changed|on file|same as)/i.test(today.trim());
  return same ? onFile : `On file: ${onFile} Update from this call: ${today}`;
}
