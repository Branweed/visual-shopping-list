// Checks the run-out timing on its own. Run: node tools/test-runout.mjs
import assert from "node:assert/strict";
import { DAY, mergeBuys, runout, packSize, packUse, guessLasts } from "../runout.js";
const now = 1_800_000_000_000, ago = n => now - n * DAY, days = ms => Math.round(ms / DAY * 10) / 10;
const run = x => runout({ now, ...x }), left = r => days(r.due - now);
let n = 0; const test = (name, fn) => { fn(); n++; console.log("ok  " + name); };

test("nothing known: asks instead of guessing a date", () => { const r = run({ buys: [], days: 7 }); assert.equal(r.stock, null); });
test("steady weekly buys: due a week after the last one", () => { const r = run({ buys: [23, 16, 9, 2].map(d => ({ d: ago(d) })) }); assert.equal(days(r.unit), 7); assert.equal(left(r), 5); });
test("list check-off and receipt from one trip count once", () => { assert.equal(mergeBuys([{ d: ago(5) }, { d: ago(4), q: 2 }]).length, 1); assert.equal(mergeBuys([{ d: ago(5) }, { d: ago(4), q: 2 }])[0].q, 2); });
test("running out early beats the gap between buys", () => { const r = run({ buys: [{ d: ago(20) }, { d: ago(10) }, { d: ago(1) }], outs: [ago(16), ago(5)] }); assert.equal(days(r.unit), 4.5); });
test("three at a time last three times as long", () => { const r = run({ buys: [{ d: ago(28), q: 1 }, { d: ago(21), q: 1 }, { d: ago(14), q: 1 }, { d: ago(7), q: 3 }] }); assert.equal(days(r.unit), 7); assert.equal(left(r), 14); });
test("old buys with no amount count as a usual-size buy", () => { const r = run({ buys: [{ d: ago(27) }, { d: ago(18) }, { d: ago(9) }, { d: ago(0), q: 3 }] }); assert.equal(left(r), 9); });
test("weights compare with the usual weight", () => { const r = run({ buys: [{ d: ago(14), w: 2 }, { d: ago(7), w: 2 }, { d: ago(0), w: 4 }] }); assert.equal(left(r), 14); });
test("a chosen number is used at first, then what really happens takes over", () => {
  assert.equal(left(run({ buys: [{ d: ago(3) }], days: 14, st: ago(3) })), 11);
  const r = run({ buys: [40, 35, 30, 25].map(d => ({ d: ago(d) })), days: 14, st: ago(41) }); assert.equal(days(r.unit), 5); });
test("history from before the number was chosen is ignored", () => { const r = run({ buys: [40, 35, 30].map(d => ({ d: ago(d) })), days: 14, st: ago(1) }); assert.equal(days(r.unit), 14); });
test("still have it: pushes the date back and teaches that it lasts longer", () => { const r = run({ buys: [{ d: ago(24) }, { d: ago(17) }, { d: ago(10) }], kept: now }); assert.ok(left(r) >= 2); assert.ok(days(r.unit) >= 12); });
test("still have it with no buys known: about half left", () => assert.equal(left(run({ kept: now, days: 10, st: now })), 5));
test("ran out, then bought again", () => { const b = [{ d: ago(14) }, { d: ago(7) }]; assert.equal(run({ buys: b, outs: [ago(1)] }).said, "out"); assert.equal(run({ buys: [...b, { d: now }], outs: [ago(1)] }).said, ""); });
test("Pantry says low: due now, until it's bought", () => { const b = [{ d: ago(20) }, { d: ago(10) }]; assert.equal(run({ buys: b, shelf: { level: "low", t: ago(1) } }).said, "low"); assert.equal(run({ buys: [...b, { d: now }], shelf: { level: "low", t: ago(1) } }).said, ""); });
test("Pantry left on plenty still runs out", () => { const r = run({ buys: [30, 23, 16, 9].map(d => ({ d: ago(d) })), shelf: { level: "plenty", t: ago(9) + 1000 } }); assert.ok(r.due < now); });
test("a count wins over the estimate", () => assert.equal(left(run({ buys: [{ d: ago(14) }, { d: ago(7) }], left: { d: now, q: 3 } })), 21));
test("buying early carries over at most one buy", () => { const r = run({ buys: [6, 4, 2, 0].map(d => ({ d: ago(d) })), days: 30, st: ago(9) }); assert.ok(r.stock <= 2.01); });
test("a long gap (moved away, stopped tracking) isn't a use rate", () => assert.equal(run({ buys: [{ d: ago(300) }, { d: ago(1) }] }).learned, 0));
test("future dates are ignored", () => assert.equal(run({ buys: [{ d: now + DAY }], outs: [now + DAY] }).stock, null));
test("pack sizes read from names", () => { assert.equal(packSize("Eggs (18 ct)").n, 18); assert.equal(packSize("Whole Milk (1 gal)").vol, 768); assert.equal(packSize("Pasta (16 oz)").wt, 16); });
test("recipe amounts become parts of a pack", () => {
  assert.equal(packUse("Eggs", { kind: "", n: 3 }), 0.25); assert.equal(packUse("Black beans", { kind: "can", n: 2 }), 2);
  assert.equal(packUse("Butter", { kind: "vol", n: 24 }), 0.25); assert.equal(packUse("Ground beef (1 lb)", { kind: "wt", n: 16 }), 1); assert.equal(packUse("Oregano", null), null); });
test("first guesses", () => { assert.equal(guessLasts("2% Milk"), 7); assert.equal(guessLasts("Mystery"), 14); });
console.log(`${n} checks passed`);
