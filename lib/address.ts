/**
 * Is this a real address in New York City? Asks the city's own public address
 * list (NYC Planning GeoSearch). No key and no account. If it's slow or down,
 * the answer is "couldn't check" and the call carries on.
 */
export type AddressCheck = { found: "yes" } | { found: "near"; suggest: string } | { found: "no" };
type Listing = { housenumber?: string; street?: string; postalcode?: string };

const SUFFIXES: Record<string, string> = { street: "st", st: "st", avenue: "ave", ave: "ave", road: "rd", rd: "rd", boulevard: "blvd", blvd: "blvd", place: "pl", pl: "pl", drive: "dr", dr: "dr", lane: "ln", ln: "ln", court: "ct", ct: "ct", parkway: "pkwy", pkwy: "pkwy", terrace: "ter", ter: "ter", way: "way", plaza: "plz", square: "sq" };
const words = (t: string) => t.toLowerCase().replace(/[.,]/g, " ").split(/\s+/).filter(Boolean);
/** The last street word, in one spelling: "Avenue" and "Ave" are the same. */
const suffixOf = (t: string) => SUFFIXES[words(t).at(-1) ?? ""] ?? "";
/** The name without its street word or "th": "East 72nd Street" and "EAST 72 STREET" are the same. */
const nameOf = (t: string) => { const w = words(t); if (w.length > 1 && SUFFIXES[w.at(-1)!]) w.pop(); return w.join("").replace(/(\d)(st|nd|rd|th)$/g, "$1").replace(/(\d)(st|nd|rd|th)(?=[a-z])/g, "$1").replace(/[^a-z0-9]/g, ""); };
const number = (t: string) => t.toLowerCase().replace(/[^a-z0-9]/g, "");
const tidy = (t: string) => t.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());

function distance(a: string, b: string) {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let last = row[0]; row[0] = i;
    for (let j = 1; j <= b.length; j++) { const keep = row[j]; row[j] = Math.min(row[j] + 1, row[j - 1] + 1, last + (a[i - 1] === b[j - 1] ? 0 : 1)); last = keep; }
  }
  return row[b.length];
}

/** Letters the caller spelled out: "B E R R Y", "B-E-R-R-Y" or "b. e. r. r. y." give "berry". */
export function spelledOut(said: string): string | null {
  let best = "", run = "";
  for (const w of said.split(/[\s.,;:!?-]+/)) { run = /^[A-Za-z]$/.test(w) ? run + w : ""; if (run.length > best.length) best = run; }
  return best.length >= 3 ? best.toLowerCase() : null;
}
/** Is this spelling the street in that address, give or take one letter? */
export const spellsStreet = (letters: string, address: string) => distance(letters, nameOf(address.trim().split(/\s+/).slice(1).join(" "))) <= 1;
/** Same house number, or the same street name give or take two letters: "Berry Street" and "55 Barry Street" are both 55 Berry Street. */
export function sameAddressRoughly(a: string, b: string) {
  const parts = (t: string) => { const w = t.trim().split(/\s+/), has = /\d/.test(w[0] ?? ""); return { n: has ? number(w[0]) : "", name: nameOf((has ? w.slice(1) : w).join(" ")) }; };
  const x = parts(a), y = parts(b);
  return (!!x.n && x.n === y.n) || (!!x.name && distance(x.name, y.name) <= 2);
}
/** The caller's address with the street name swapped for what they spelled. */
export function respell(street: string, letters: string) {
  const w = street.trim().split(/\s+/), last = w.at(-1) ?? "";
  return [w[0], tidy(letters), ...(w.length > 2 && SUFFIXES[last.toLowerCase().replace(/\./g, "")] ? [tidy(last)] : ["Street"])].join(" ");
}

/** Compares what the caller said with the city's listings. Plain code, so it can be tested. */
export function judgeAddress(street: string, zip: string, listings: Listing[]): AddressCheck {
  const [first, ...rest] = street.trim().split(/\s+/), said = rest.join(" ");
  if (!/\d/.test(first ?? "") || !said) return { found: "no" };
  const here = listings.filter((p) => p.postalcode === zip && p.housenumber && p.street && number(p.housenumber) === number(first));
  const say = (p: Listing) => `${p.housenumber} ${tidy(p.street!)}`;
  const same = here.filter((p) => nameOf(p.street!) === nameOf(said));
  if (same.some((p) => suffixOf(p.street!) === suffixOf(said))) return { found: "yes" };
  // Right name, but "Street" or "Avenue" is missing or different.
  if (same[0]) return { found: "near", suggest: say(same[0]) };
  // Speech-to-text hears "Barry" for "Berry".
  const close = here.map((p) => ({ p, d: distance(nameOf(p.street!), nameOf(said)) })).sort((a, b) => a.d - b.d)[0];
  if (close && close.d <= 2 && close.d < nameOf(said).length / 2) return { found: "near", suggest: say(close.p) };
  return { found: "no" };
}

export async function checkAddress(street: string, zip: string): Promise<AddressCheck | null> {
  try {
    const url = `https://geosearch.planninglabs.nyc/v2/search?size=10&text=${encodeURIComponent(`${street}, ${zip}`)}`;
    const r = await fetch(url, { signal: AbortSignal.timeout(1500) });
    if (!r.ok) return null;
    const body: any = await r.json();
    return judgeAddress(street, zip, (body.features ?? []).map((f: any) => f.properties ?? {}));
  } catch { return null; }
}
