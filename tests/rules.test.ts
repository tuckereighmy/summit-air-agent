import assert from "node:assert/strict";
import { test } from "node:test";
import { detectDanger, rateUrgency, serviceArea, phoneDigits, heardZip } from "../lib/rules";

const danger: [string, string | null, string?][] = [
  ["I smell gas in my kitchen", "gas"],
  ["there's a gas smell near the furnace", "gas"],
  ["it smells like rotten eggs down here", "gas"],
  ["I think we have a gas leak", "gas"],
  ["the basement smells like eggs", "gas"],
  ["I'm smelling something like gas", "gas"],
  ["my carbon monoxide detector is going off", "carbon_monoxide"],
  ["the CO alarm keeps beeping", "carbon_monoxide"],
  ["the unit is sparking", "fire"],
  ["there's smoke coming from the furnace", "fire"],
  ["Yeah, a little", "gas", "Do you smell gas or rotten eggs?"],
  ["No gas smell, but the furnace is smoking", "fire"],
  ["No, I don't smell any gas", null],
  ["I don't smell gas", null],
  ["There's no gas smell", null],
  ["it's a gas furnace", null],
  ["my gas bill is really high", null],
  ["I have a gas boiler and it won't turn on", null],
  ["my AC went out", null],
  ["Yeah", null, "Is this a house or a business?"],
  ["No", null, "Do you smell gas?"],
  ["The smoke detector battery needs changing", null],
  ["I need a furnace tune-up", null],
  ["I need to change my carbon monoxide detector battery", null],
];
for (const [said, expected, asked] of danger)
  test(`danger: "${said}" → ${expected}`, () => assert.equal(detectDanger(said, asked), expected));

const jan = new Date("2027-01-15T15:00:00Z"), jul = new Date("2027-07-15T15:00:00Z");
test("no heat + elderly in January", () => assert.equal(rateUrgency({ issue: "no_heat", vulnerable: true, now: jan }).urgency, "priority"));
test("no heat in January, nobody at risk", () => assert.equal(rateUrgency({ issue: "no_heat", vulnerable: false, now: jan }).urgency, "priority"));
test("no heat in July", () => assert.equal(rateUrgency({ issue: "no_heat", vulnerable: false, now: jul }).urgency, "standard"));
test("no AC + medical condition", () => assert.equal(rateUrgency({ issue: "no_ac", vulnerable: true, now: jul }).urgency, "priority"));
test("no AC, nobody at risk", () => assert.equal(rateUrgency({ issue: "no_ac", vulnerable: false, now: jul }).urgency, "standard"));
test("maintenance", () => assert.equal(rateUrgency({ issue: "maintenance", now: jan }).urgency, "maintenance"));
test("danger beats everything", () => assert.equal(rateUrgency({ danger: "gas", issue: "maintenance", now: jul }).urgency, "danger"));

for (const [zip, want] of [["10025","in"],["11215","in"],["11375","in"],["11691","in"],["10451","out"],["10301","out"],["11530","out"],["07030","out"],["10463","check"],["11001","check"],["1002","bad_zip"]] as const)
  test(`zip ${zip} → ${want}`, () => assert.equal(serviceArea(zip).status, want));
test("phone", () => { assert.equal(phoneDigits("+1 (917) 555-0142"), "9175550142"); assert.equal(phoneDigits("555"), null); });
for (const [said, want] of [["the carbon monoxide alarm went off last night","carbon_monoxide"],["I smell propane","gas"],["there's a weird odor, kind of like gas","gas"],["something stinks like rotten eggs by the boiler","gas"],["not sure, it might be a gas smell","gas"],["I'm not smelling gas","danger-none"],["we switched from gas to electric and it doesn't smell","danger-none"],["no heat and my grandmother is eighty two","danger-none"]] as const)
  test(`danger 2: "${said}"`, () => assert.equal(detectDanger(said), want === "danger-none" ? null : want));
import { digitSpeaker, sayDigits, seasonMismatch, unsayDigits } from "../lib/rules";
const speak = (t: string, chunk = 3) => { let o = ""; const d = digitSpeaker((x) => { o += x; }); for (let i = 0; i < t.length; i += chunk) d.push(t.slice(i, i + chunk)); d.flush(); return o; };
for (const [i, o] of [["the number ending in 2351?", "the number ending in two three five one?"], ["ZIP 11225.", "ZIP one one two two five."], ["at 214 Ocean Avenue, unit 3B", "at 214 Ocean Avenue, unit 3B"], ["call 718-555-0161, okay?", "call seven one eight five five five zero one six one, okay?"], ["between 10 and noon", "between 10 and noon"], ["at 22-10 Steinway Street", "at 22-10 Steinway Street"], ["at 1180 East 24th Street", "at 1180 East 24th Street"]])
  for (const n of [1, 3, 50]) test(`speak "${i}" in ${n}s`, () => assert.equal(speak(i, n), o));
test("digits round trip", () => assert.equal(unsayDigits(`ending in ${sayDigits("0161")}. Is`), "ending in 0161. is"));
test("AC in December", () => assert.equal(seasonMismatch("no_ac", new Date("2026-12-02T20:00:00Z")), "cooling_in_winter"));
test("heat in July", () => assert.equal(seasonMismatch("no_heat", jul), "heating_in_summer"));
test("heat in December", () => assert.equal(seasonMismatch("no_heat", new Date("2026-12-02T20:00:00Z")), null));

import { clearYes } from "../lib/rules";
const more: [string, string | null, string?][] = [
  // Found by reviewers: these were missed.
  ["I have no heat and I smell gas", "gas"], ["My heat is not working and I smell gas", "gas"], ["My furnace isn't working and there's a gas smell", "gas"],
  ["There's no heat and the carbon monoxide alarm is going off", "carbon_monoxide"], ["I smell gas and I don't know where the leak is", "gas"], ["I'm not sure if I smell gas", "gas"],
  ["The furnace smells like gas and I don't have a carbon monoxide detector", "gas"], ["I don't have any heat and it smells like rotten eggs", "gas"], ["No heat I smell gas", "gas"], ["There's no heat it smells like gas in the basement", "gas"],
  ["It's not heating and there's smoke coming from the furnace", "fire"], ["There's a fire in my furnace", "fire"], ["There's smoke in my basement", "fire"], ["I see smoke", "fire"], ["The heat pump is smoking", "fire"], ["there's a burning plastic smell", "fire"], ["smoke alarm is going off", "fire"],
  ["My CO2 detector is going off", "carbon_monoxide"], ["My C.O. detector is going off", "carbon_monoxide"], ["The C O detector is going off", "carbon_monoxide"], ["My carbon monoxide detector in the upstairs hallway keeps beeping", "carbon_monoxide"], ["the carbon monoxide detector is ringing", "carbon_monoxide"], ["the carbon monoxide alarm is chirping", "carbon_monoxide"],
  ["I think the gas line is leaking", "gas"], ["It smells gassy down here", "gas"], ["it smells, like, gas", "gas"], ["It smells something not right like gas", "gas"], ["we had a gas smell last night", "gas"],
  ["Yeah a bit", "fire", "Do you see any smoke or flames?"],
  // Found by reviewers: these were false alarms.
  ["The pilot flame keeps going out", null], ["Flame sensor is bad", null], ["The pilot flame went out", null], ["the burner flame keeps going out", null], ["The igniter sparks but it won't light", null], ["it clicks and sparks and then nothing", null], ["I can see a flame but no heat", null],
  ["I'm in a co-op and the radiator is leaking", null], ["No, the carbon monoxide detector is not beeping", null], ["The furnace is not smoking", null], ["I can't smell gas", null], ["Nothing smells like gas", null], ["There wasn't a gas smell", null], ["it doesn't smell like gas", null], ["I don't really smell any gas", null],
  ["Yeah, no, nothing like that", null, "Do you smell gas or rotten eggs?"], ["Yeah", null, "Do you have a carbon monoxide detector?"], ["No", null, "Do you see any smoke or flames?"],
  ["We had a gas leak last year and it was fixed, now the heat is out", null], ["I have a gas stove and a gas furnace and neither works", null], ["my co-worker said to call", null], ["it smells musty near the gas furnace", null], ["there's a dusty burning smell when it kicks on", null], ["my fireplace is fine", null], ["it's high time I got a tune-up", null],
];
for (const [said, expected, asked] of more) test(`danger 3: "${said}"${asked ? ` after "${asked}"` : ""} → ${expected}`, () => assert.equal(detectDanger(said, asked), expected));
for (const [t2, want] of [["Yes, that's right", true], ["Yep.", true], ["That's correct", true], ["Mm-hmm", true], ["Sounds good", true], ["Sure, no problem", true], ["No, that's not correct.", false], ["Um, no, that's wrong", false], ["Sorry, that's the wrong address", false], ["Uh, hold on", false], ["Hmm, what does it cost?", false], ["Yes but can we do Friday", false], ["Can we do Friday?", false], ["", false]] as const)
  test(`yes: "${t2}" → ${want}`, () => assert.equal(clearYes(t2), want));
test("weak heat + elderly in winter", () => assert.equal(rateUrgency({ issue: "weak_heat", vulnerable: true, now: jan }).urgency, "priority"));
test("no heat + elderly in July", () => assert.equal(rateUrgency({ issue: "no_heat", vulnerable: true, now: jul }).urgency, "priority"));

import { claimsBooked, isSpanish, neverAsked, withAccessOnFile, promisesCallback } from "../lib/checks";
for (const [said, want] of [["huele a gas", "gas"], ["no tengo calefacción y huele a gas", "gas"], ["hay una fuga de gas", "gas"], ["la alarma de monóxido está sonando", "carbon_monoxide"], ["sale humo del calentador", "fire"], ["hay humo en la cocina", "fire"], ["no huele a gas", null], ["mi estufa de gas no funciona", null], ["no hay humo", null], ["hola no tengo calefacción", null]] as const)
  test(`spanish danger: ${said}`, () => assert.equal(detectDanger(said), want));
for (const [said, want] of [["Hola, no tengo calefacción", true], ["Do you speak Spanish?", true], ["I live on Casa Street", false], ["My name is Maria Alvarez", false], ["no heat since Tuesday", false]] as const)
  test(`spanish: ${said}`, () => assert.equal(isSpanish(said), want));
test("real booking claim", () => assert.equal(claimsBooked("You're all set for Friday."), true));
test("not a booking claim", () => assert.equal(claimsBooked("It's not booked yet."), false));
test("calling from isn't a promise", () => assert.equal(promisesCallback("We'll use the number you're calling from."), false));
test("technician isn't a promise", () => assert.equal(promisesCallback("The technician will call you on the way."), false));
test("office is a promise", () => assert.equal(promisesCallback("The office will call you back."), true));
test("skipped questions are caught", () => assert.equal(neverAsked({ agent: "Is this a home or a business?", caller: "Home.", issue: "weak_heat", accountFound: false, access: "none" }).length, 3));
test("curly apostrophe claim", () => assert.equal(claimsBooked("You’re all set."), true));

// Found in the architecture review.
const review: [string, string | null, string?][] = [
  ["No we smell gas in the basement", "gas"], ["no I smell gas", "gas"], ["nah there's a gas smell", "gas"], ["No it smells like rotten eggs", "gas"],
  ["I had a gas leak last year and now the heat is out and I smell gas again", "gas"], ["the carbon monoxide detector is reading 80", "carbon_monoxide"], ["my carbon monoxide alarm got triggered", "carbon_monoxide"],
  ["No I don't smell gas", null], ["no there is no gas smell", null], ["no I haven't smelled any gas", null], ["there was a gas leak but it got fixed months ago", null], ["No we have a gas furnace", null],
];
for (const [said, expected, asked] of review) test(`danger 4: "${said}" → ${expected}`, () => assert.equal(detectDanger(said, asked), expected));
for (const t3 of ["alright", "uh huh", "mhm", "Mm hmm"]) test(`yes: "${t3}"`, () => assert.equal(clearYes(t3), true));
test("alright but", () => assert.equal(clearYes("alright but can we do Friday"), false));
for (const t4 of ["Great, I have you down for today between 10 and noon.", "I have you booked for Friday.", "I've got you scheduled for tomorrow."]) test(`claim: ${t4}`, () => assert.equal(claimsBooked(t4), true));
test("no claim: once I have you booked", () => assert.equal(claimsBooked("Once I have you booked, the technician will call."), false));
for (const t5 of ["The office will give you a call.", "A team member will reach out shortly.", "Somebody will call you back today."]) test(`promise: ${t5}`, () => assert.equal(promisesCallback(t5), true));
import { GREETING } from "../lib/prompt";
test("the greeting doesn't count as asking about the system", () => assert.ok(neverAsked({ agent: GREETING, caller: "my heat is out", issue: "weak_heat", accountFound: true, access: "none" }).includes("what kind of system it is")));
for (const q of ["What kind of heating system do you have?", "Is it a furnace or a boiler?", "Which system is it?"]) test(`asks system: ${q}`, () => assert.ok(!neverAsked({ agent: q, caller: "my heat is out", issue: "weak_heat", accountFound: true, access: "none" }).includes("what kind of system it is")));
test("spanglish isn't a switch", () => assert.equal(isSpanish("Hola, yes my heat is out, gracias"), false));
test("spanish with gas still spanish", () => assert.equal(isSpanish("Hola, no tengo calefacción y huele a gas en la cocina"), true));

const zips: [string, string | null][] = [
  ["Um, 18015.", "18015"], ["1 8 0 1 5", "18015"], ["one eight zero one five", "18015"], ["My ZIP is 18015", "18015"],
  ["18015 is my ZIP", "18015"], ["1503 Creek Road, 18015.", "18015"], ["No, it's 11215.", "11215"],
  ["13520 Roosevelt Avenue", null], ["13520 Roosevelt Avenue, Queens 11354", "11354"], ["My house number is 13520.", null],
  ["347-555-0186", null], ["3475550186", null], ["610 555 2351", null], ["1503 Creek Road", null], ["Yeah.", null],
];
for (const [said, want] of zips) test(`zip in: ${said}`, () => assert.equal(heardZip(said), want));
test("Bethlehem, PA is outside", () => assert.equal(serviceArea(heardZip("Um, 18015.")!).status, "out"));

const FILE = "Buzzer 3B. No pets.";
test("no change keeps the notes on file", () => assert.equal(withAccessOnFile(FILE, "no change"), FILE));
test("a new dog is added", () => assert.match(withAccessOnFile(FILE, "They got a dog"), /Buzzer 3B.*Update.*dog/));
test("new customers keep their own answer", () => assert.equal(withAccessOnFile(null, "none"), "none"));
test("asking what changed counts as asking", () => assert.equal(neverAsked({ agent: "Is this a home or a business? Has anything changed with getting in, or pets?", caller: "Home. No.", issue: "weak_heat", accountFound: true, systemOnFile: true, access: "no change" }).length, 0));
const under = (agent: string) => neverAsked({ agent, caller: "I'm a member, but the account's under a different name. Maria Alvarez.", issue: "weak_heat", accountFound: true, systemOnFile: true, access: "none" }).some((m) => /own name/.test(m));
test("account name isn't the caller's name", () => assert.equal(under("And may I have the name on the account?"), true));
test("asked the caller's own name", () => assert.equal(under("What's the name on the account, and what's your name?"), false));

// From the December 3 phone tests: speech-to-text dropped the "had", and split the sentence.
for (const [said, want] of [["We to gas leak last year. Um, it was fixed and now my heat's up.", null], ["gas leak two years ago, heat is out today", null], ["Uh, no problem. Um, we're just smelling some gas in the basement.", "gas"], ["there's been a gas smell since last month", "gas"], ["the gas smell from last year is back again", "gas"], ["Um, my carbon monoxide detector is reading about 80.", "carbon_monoxide"], ["Uh, I need to change a battery in my carbon monoxide detector.", null]] as const)
  test(`phone test: "${said}" → ${want}`, () => assert.equal(detectDanger(said), want));
import { buildInstructions } from "../lib/prompt";
import type { PromptContext } from "../lib/prompt";
const ctx: PromptContext = { now: new Date("2026-12-03T15:00:00Z"), callerPhone: null, callerIdMatch: [], facts: {}, urgency: null, urgencyReason: null, visitId: null, danger: null, account: null, callback: null, offered: [], prepared: null };
test("address on file is announced", () => assert.match(buildInstructions({ ...ctx, address: "on_file" }), /we've been out to your home before/));
test("address not on file asks new or returning", () => assert.match(buildInstructions({ ...ctx, address: "not_on_file" }), /new customer/));
test("already answered: don't ask again", () => assert.doesNotMatch(buildInstructions({ ...ctx, address: "not_on_file", facts: { says_member: false } }), /new customer/));
test("no membership question in the script", () => assert.doesNotMatch(buildInstructions({ ...ctx }), /Are they a member/));
test("safety mode says the office will call", () => assert.match(buildInstructions({ ...ctx, danger: "gas", callback: "safety" }), /once the home is safe, and our office will call you back soon/));
test("safety mode never tells Casey to use a tool for the callback", () => assert.doesNotMatch(buildInstructions({ ...ctx, danger: "gas", callback: null }), /create_callback/));

// From the second round of phone tests.
import { judgeAddress } from "../lib/address";
import { isEcho } from "../lib/checks";
const city = [{ housenumber: "55", street: "RUTLEDGE STREET", postalcode: "11249" }, { housenumber: "55", street: "BERRY STREET", postalcode: "11249" }, { housenumber: "350", street: "5 AVENUE", postalcode: "10118" }, { housenumber: "22-10", street: "STEINWAY STREET", postalcode: "11105" }, { housenumber: "200", street: "EAST 72 STREET", postalcode: "10021" }];
test("a real address", () => assert.deepEqual(judgeAddress("55 Berry Street", "11249", city), { found: "yes" }));
test("misheard street name", () => assert.deepEqual(judgeAddress("55 Barry Street", "11249", city), { found: "near", suggest: "55 Berry Street" }));
test("street word left off", () => assert.deepEqual(judgeAddress("55 Berry", "11249", city), { found: "near", suggest: "55 Berry Street" }));
test("made-up address", () => assert.deepEqual(judgeAddress("1503 Creek Road", "11249", city), { found: "no" }));
test("right street, wrong ZIP", () => assert.deepEqual(judgeAddress("55 Berry Street", "11201", city), { found: "no" }));
test("5th Avenue is 5 AVENUE", () => assert.deepEqual(judgeAddress("350 5th Avenue", "10118", city), { found: "yes" }));
test("Queens house number", () => assert.deepEqual(judgeAddress("2210 Steinway Street", "11105", city), { found: "yes" }));
test("East 72nd Street", () => assert.deepEqual(judgeAddress("200 East 72nd St", "10021", city), { found: "yes" }));
import { OLD_GREETINGS } from "../lib/prompt";
for (const e of ["Air, this is Casey.", "What's going on with your heating?", "Who am I speaking with today?"]) test(`echo: ${e}`, () => assert.equal(isEcho(e, [GREETING, ...OLD_GREETINGS]), true));
for (const e of ["Hey Casey.", "My heating is out.", "this is Tucker", "Uh, Tucker, Amy.", "Maria Alvarez", "Hi, I smell gas"]) test(`not an echo: ${e}`, () => assert.equal(isEcho(e, [GREETING, ...OLD_GREETINGS]), false));
for (const e of ["Summit.", "Casey.", "Summit Air", "speaking with today"]) test(`short echo: ${e}`, () => assert.equal(isEcho(e, [GREETING, ...OLD_GREETINGS]), true));
test("Summit is never a caller's name", () => assert.equal(firstNameHeard("Summit."), null));
test("holding a spot is a claim", () => assert.equal(claimsBooked("Great, I’ll hold that spot for you."), true));
test("I'll have someone call is a promise", () => assert.equal(promisesCallback("I'll have someone from the office call you to discuss pricing."), true));
test("says used before, address not on file: still said", () => assert.match(buildInstructions({ ...ctx, address: "not_on_file", facts: { says_member: true } }), /doesn't look like we have your address/));
test("said once, not again", () => assert.doesNotMatch(buildInstructions({ ...ctx, address: "not_on_file", addressSaid: true }), /doesn't look like we have your address/));
test("fake address is questioned", () => assert.match(buildInstructions({ ...ctx, addressCheck: { street: "1503 Creek Road", zip: "11249", real: "no" } }), /Can you spell the street name for me\?/));
test("misheard address: ask to spell, never suggest", () => { const p = buildInstructions({ ...ctx, addressCheck: { street: "55 Barry Street", zip: "11249", real: "near", suggest: "55 Berry Street" } }); assert.match(p, /Can you spell the street name for me\?/); assert.doesNotMatch(p, /Berry/); });

// Batch 2 of the phone tests.
test("area code means ZIP", () => assert.equal(heardZip("Hey, my heat's out. Um, I'm in 18015 area code."), "18015"));
test("my area code is", () => assert.equal(heardZip("my area code is 11249"), "11249"));
test("priority is said once", () => assert.match(buildInstructions({ ...ctx, urgency: "priority", urgencyReason: "No heat in winter", prioritySaid: true }), /Don't say it again/));
test("returning customer is recognized by name and ZIP", () => assert.match(buildInstructions({ ...ctx, maybeKnown: true }), /we may have you on file/));
test("name, then address, then the problem", () => { const p = buildInstructions({ ...ctx }); assert.ok(p.indexOf("first and last name") < p.indexOf("Can you give me your address") && p.indexOf("Can you give me your address") < p.indexOf("The problem, and when it started")); });
test("greeting asks who's calling", () => assert.match(GREETING, /Who am I speaking with/));
test("no confirmed address goes to a person", () => assert.match(buildInstructions({ ...ctx, addressUnconfirmed: "1503 Creek Road" }), /someone from our office call you/));

// The name-first call that looped.
import { repeatedQuestion } from "../lib/checks";
test("same question twice is caught", () => assert.ok(repeatedQuestion(["Just a second. Thanks, Amy. Can you give me your address, including the ZIP code?", "Thank you for clarifying, Tucker. Can you give me your address, including ZIP code?"])));
test("different questions aren't", () => assert.equal(repeatedQuestion(["Thanks, Tucker. Can you give me your address?", "Thanks. What's going on with your heating or cooling?"]), null));
test("one question isn't a repeat", () => assert.equal(repeatedQuestion(["Can you give me your address?"]), null));
test("repeat warning reaches the prompt", () => assert.match(buildInstructions({ ...ctx, repeating: "Can you give me your address?" }), /Don't ask it a third time/));

// The call where a confirmed address was un-confirmed later.
import { firstNameHeard } from "../lib/checks";
for (const [said, want] of [["Uh, Tucker, Amy.", "Tucker"], ["All right, Toby. Amy.", "Toby"], ["My name is Tucker. Last name is Amy.", "Tucker"], ["Hi, this is Maria Alvarez", "Maria"], ["It's Denise.", "Denise"], ["My heat's out.", null], ["I'm looking to schedule a checkup", null], ["Yeah, hi, we smell gas", null], ["No.", null]] as const)
  test(`first name in "${said}"`, () => assert.equal(firstNameHeard(said), want));
test("first name reaches the prompt", () => assert.match(buildInstructions({ ...ctx, heardName: "Tucker" }), /Say "Thanks, Tucker\."/));
test("confirmed address reaches the prompt", () => assert.match(buildInstructions({ ...ctx, confirmedAddress: "55 Berry Street" }), /CONFIRMED ADDRESS: 55 Berry Street/));

// Spell it out, don't guess.
import { respell, spelledOut, spellsStreet } from "../lib/address";
for (const [said, want] of [["B E R R Y", "berry"], ["Yeah, B E R R Y.", "berry"], ["It's B-E-R-R-Y", "berry"], ["b. e. r. r. y.", "berry"], ["I mean, it's B E R Y, but it is pronounced Barry.", "bery"], ["1503. K R E E K.", "kreek"], ["55 Barry Street", null], ["It's a home", null], ["Apartment 3 D", null]] as const)
  test(`spelled: ${said}`, () => assert.equal(spelledOut(said), want));
test("spelling matches the real street", () => assert.equal(spellsStreet("berry", "55 Berry Street"), true));
test("one letter off still matches", () => assert.equal(spellsStreet("bery", "55 Berry Street"), true));
test("a different street doesn't", () => assert.equal(spellsStreet("kreek", "55 Berry Street"), false));
test("respelled address", () => assert.equal(respell("55 Barry Street", "berry"), "55 Berry Street"));
test("respelled, no street word", () => assert.equal(respell("55 Barry", "berry"), "55 Berry Street"));

test("residential or business counts as asked", () => assert.ok(!neverAsked({ agent: "Is this a residential address or a business?", caller: "Residential.", issue: "weak_heat", accountFound: true, systemOnFile: true, access: "doorman" }).some((m) => /residential/.test(m))));
test("a co-op is an answer", () => assert.ok(!neverAsked({ agent: "", caller: "it's a co-op", issue: "weak_heat", accountFound: true, systemOnFile: true, access: "doorman" }).some((m) => /residential/.test(m))));
test("prompt asks residential or business", () => assert.match(buildInstructions({ ...ctx }), /Is this a residential address or a business\?/));

// The note-taker dropped the house number ("Berry Street") after the address was confirmed.
import { sameAddressRoughly } from "../lib/address";
for (const [a, want] of [["Berry Street", true], ["55 Barry Street", true], ["55 Bery", true], ["Barry", true], ["99 Fake Street", false], ["1503 Creek Road", false]] as const)
  test(`same address as 55 Berry Street: ${a}`, () => assert.equal(sameAddressRoughly(a, "55 Berry Street"), want));

test("no ZIP yet: ask for it", () => assert.match(buildInstructions({ ...ctx, askZip: true }), /Ask for the five-digit ZIP next/));
