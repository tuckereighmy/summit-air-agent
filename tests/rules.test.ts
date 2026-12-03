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
  ["it smells like something's burning", "fire"],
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
