import assert from "node:assert/strict";
import { test } from "node:test";
import { detectDanger, rateUrgency, serviceArea, phoneDigits } from "../lib/rules";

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

import { claimsBooked, isSpanish, neverAsked, promisesCallback } from "../lib/checks";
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
