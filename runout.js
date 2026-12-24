// ⏳ RUN-OUT TIMING: works out how long things last at home and when the next one is needed.
// Plain math with no screen or Firebase code, so it can be tested on its own (tools/test-runout.mjs).
export const DAY = 864e5;
export const median = a => { const b = a.slice().sort((x, y) => x - y), m = b.length >> 1; return !b.length ? 0 : b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; };
const SAME_TRIP = 2 * DAY;      // two check-offs this close together are one purchase
const GUESS_DAYS = 14;          // nothing known yet
const PLENTY = 0.75, LOW = 0.1; // what "plenty" and "running low" are worth when nothing better is known, in packs

// Purchases: [{ d, q, w }] sorted, with repeats from the same trip (list, then receipt) counted once.
// q = how many, w = pounds for things sold by weight (compared with the usual weight). Old purchases with no
// amount saved count as a usual-size buy, so learning the amounts later doesn't throw the timing off.
export function mergeBuys(list) {
  const rows = (list || []).filter(b => b && b.d > 0), ws = rows.filter(b => b.w > 0).map(b => b.w), mid = median(ws);
  const all = rows.map(b => ({ d: b.d, q: b.w > 0 ? b.w / mid : b.q > 0 ? Math.min(99, b.q) : 0 })).sort((a, b) => a.d - b.d);
  const out = [];
  all.forEach(b => {
    const last = out[out.length - 1];
    if (last && b.d - last.d < SAME_TRIP) last.q = Math.max(last.q, b.q); else out.push(b);
  });
  const usual = median(out.filter(b => b.q > 0).map(b => b.q)) || 1;
  out.forEach(b => { if (!b.q) b.q = usual; });
  return out;
}

/* What's known about one thing:
   buys  [{ d, q }]   when it was bought and how many
   outs  [time]       when someone said it ran out (or that it's needed)
   kept  time         the last "still have it"
   left  { d, q }     a count: q packs were left at time d
   days, st           how long one lasts, as chosen by a person, and when they chose it
   shelf { level, t } the Pantry's plenty / low / out, and when it was set
   Returns { unit, sure, learned, known, stock, due, last, typical, said }: times in ms, unit = how long one pack lasts. */
export function runout(x) {
  const now = x.now || Date.now();
  const buys = mergeBuys(x.buys).filter(b => b.d <= now), outs = (x.outs || []).filter(d => d > 0 && d <= now).sort((a, b) => a - b);
  // How long each purchase lasted: until it ran out, or until the next one was bought.
  const spans = [];
  buys.forEach((b, i) => {
    const next = buys[i + 1], out = outs.find(d => d > b.d && (!next || d <= next.d)), end = out || (next && next.d);
    if (!end || end - b.d < DAY / 2 || end - b.d > 200 * DAY) return;
    spans.push({ end, per: (end - b.d) / b.q });
  });
  const set = x.days > 0 ? x.days * DAY : 0;
  const use = spans.filter(s => !set || s.end > (x.st || 0)).slice(-5).map(s => s.per);
  // A number a person chose counts for less with each purchase that shows how long it really lasts.
  let unit = set ? (use.length >= 3 ? median(use) : (set * (3 - use.length) + use.reduce((a, b) => a + b, 0)) / 3) : use.length ? median(use) : 0;
  const learned = use.length, known = unit > 0;
  if (!known) unit = GUESS_DAYS * DAY;
  unit = Math.max(DAY / 2, Math.min(365 * DAY, unit));

  const lastBuy = buys[buys.length - 1] || null, lastOut = outs[outs.length - 1] || 0;
  const step = u => Math.max(2 * DAY, u * 0.25);   // "still have it" is worth at least this much longer
  // Still have it past the date it should have run out? Then it lasts longer than we thought.
  const heldTo = Math.max(x.kept || 0, x.shelf && x.shelf.level === "plenty" ? x.shelf.t || 0 : 0);
  if (lastBuy && heldTo > lastBuy.d && lastOut < lastBuy.d) unit = Math.min(365 * DAY, Math.max(unit, (heldTo - lastBuy.d + step(unit)) / lastBuy.q));

  // Walk through everything that happened, keeping track of how much should be left.
  const ev = buys.map(b => ({ d: b.d, k: "buy", q: b.q, o: 0 }));
  outs.forEach(d => ev.push({ d, k: "out", o: 3 }));
  if (x.kept > 0) ev.push({ d: x.kept, k: "kept", o: 2 });
  if (x.left && x.left.d > 0) ev.push({ d: x.left.d, k: "left", q: Math.max(0, x.left.q || 0), o: 4 });
  if (x.shelf && x.shelf.t > 0) ev.push({ d: x.shelf.t, k: "shelf:" + x.shelf.level, o: 1 });
  ev.sort((a, b) => a.d - b.d || a.o - b.o);
  let stock = null, t = 0, said = "", empty = 0;
  const pass = to => { if (stock == null) return; const need = stock * unit; if (stock > 0 && to - t >= need) empty = t + need; stock = Math.max(0, stock - (to - t) / unit); t = to; };
  for (const e of ev) {
    if (e.d > now) continue;
    pass(e.d); t = e.d;
    const was = stock;
    if (e.k === "buy") { stock = e.q + Math.min(e.q, stock || 0); said = ""; }
    else if (e.k === "out") { stock = 0; empty = e.d; said = "out"; }
    else if (e.k === "left") { stock = e.q; said = e.q > 0 ? "" : "out"; if (!e.q) empty = e.d; }
    else if (e.k === "kept") { stock = was == null ? 0.5 : Math.max(was, step(unit) / unit); said = ""; }
    else if (e.k === "shelf:out") { stock = 0; empty = e.d; said = "out"; }
    else if (e.k === "shelf:low") { stock = was == null ? LOW : Math.min(was, LOW); said = "low"; }
    else if (e.k === "shelf:plenty") { stock = was == null ? PLENTY : Math.max(was, step(unit) / unit); said = ""; }
  }
  pass(now);
  const due = stock == null ? 0 : stock > 0 ? now + stock * unit : (empty || now);
  return { unit, learned, known, sure: learned >= 2 || (set > 0 && known), stock, due, said,
    last: lastBuy ? lastBuy.d : 0, typical: lastBuy ? median(buys.slice(-5).map(b => b.q)) : 1 };
}

// A first guess at how many days one lasts in a family kitchen. Only a starting point: every answer corrects it.
const LASTS = [
  [/paper towel|toilet paper|napkin|tissue/, 21], [/diaper|wipes/, 10], [/detergent|softener|dish soap|trash bag|shampoo|conditioner|toothpaste|body wash|deodorant|foil|plastic wrap/, 42],
  [/(dog|cat|pet) food|kibble|litter/, 21],
  [/\b(oil|vinegar|ketchup|mustard|mayo|mayonnaise|soy sauce|hot sauce|syrup|honey|spice|seasoning|salt|pepper|flour|sugar)\b/, 60],
  [/peanut butter|jelly|jam|coffee|rice|cereal|oat/, 21], [/butter|cheese|egg|yogurt|yoghurt|creamer|sour cream/, 12],
  [/milk|bread|juice|banana|berr|lettuce|salad|spinach|bagel|\bbuns?\b|\brolls?\b|apple|grape/, 7],
  [/chicken|beef|pork|turkey|ham|bacon|sausage|fish|shrimp|steak/, 7], [/chips|cracker|cookie|snack|soda|water|seltzer/, 10]
];
export const guessLasts = name => { const n = String(name || "").toLowerCase(), hit = LASTS.find(l => l[0].test(n)); return hit ? hit[1] : GUESS_DAYS; };

/* ---------- how much of a pack does a recipe use? Rough on purpose: a person checks it. ---------- */
const OZ = { oz: 1, ounce: 1, ounces: 1, lb: 16, lbs: 16, pound: 16, pounds: 16, g: 0.03527, kg: 35.27 };
const TSP = { gal: 768, gallon: 768, gallons: 768, qt: 192, quart: 192, pt: 96, pint: 96, "fl oz": 6, l: 202.9, liter: 202.9, ml: 0.2029 };
// Usual pack sizes when the name doesn't say: weight (wt, oz), liquid or scooped amount (vol, tsp) and pieces (n).
const PACKS = [
  [/\begg/, { n: 12 }], [/^butter|\bbutter$/, { wt: 16, vol: 96, stick: 4 }], [/\bmilk\b/, { vol: 768 }], [/cream cheese/, { wt: 8, vol: 48 }],
  [/shredded|mozzarella|cheddar|parmesan|cheese/, { wt: 8, vol: 96, slice: 12 }], [/sour cream|yogurt|ricotta/, { wt: 16, vol: 96 }],
  [/broth|stock/, { vol: 192, wt: 32 }], [/\bflour\b/, { wt: 80, vol: 864 }], [/\bsugar\b/, { wt: 64, vol: 432 }], [/\brice\b/, { wt: 32, vol: 230 }],
  [/pasta|spaghetti|macaroni|penne|ziti|noodle|linguine/, { wt: 16, vol: 240 }], [/\boil\b/, { vol: 288 }], [/garlic/, { clove: 10, n: 1 }], [/celery/, { stalk: 9, n: 1 }],
  [/bread/, { slice: 20, n: 1 }], [/tortilla|\bbuns?\b|\brolls?\b|bagel/, { n: 8 }], [/bacon/, { slice: 14, wt: 12 }],
  [/ketchup|mustard|mayo|soy sauce|syrup|honey|salsa|bbq sauce/, { vol: 96 }],
  [/potato/, { wt: 80, n: 12 }], [/onion/, { wt: 48, n: 6, vol: 288 }], [/carrot/, { wt: 16, n: 7 }], [/apple|orange|lemon|lime|pepper|tomato|banana/, { n: 6, wt: 32 }],
  [/chicken|beef|pork|turkey|sausage|fish|shrimp|steak/, { wt: 24, n: 6 }], [/frozen|vegetable|\bcorn\b|\bpeas\b|broccoli|green bean/, { wt: 12, vol: 144 }]
];
// "Whole milk (1 gal)" → { vol: 768 }, "Eggs (18 ct)" → { n: 18 }
export function packSize(name) {
  const n = String(name || "").toLowerCase(), hit = PACKS.find(p => p[0].test(n)), size = { ...(hit ? hit[1] : {}) };
  const m = n.match(/(\d+(?:\.\d+)?)\s*-?\s*(fl oz|ounces?|oz|pounds?|lbs?|kg|g|gallons?|gal|quart|qt|pint|pt|liter|ml|l|ct|count|pack|pk)\b/);
  if (m) {
    const v = +m[1], u = m[2], scale = (k, to) => { if (size[k]) { const f = to / size[k]; Object.keys(size).forEach(z => { size[z] *= f; }); } size[k] = to; };
    if (OZ[u] && v > 0) scale("wt", v * OZ[u]); else if (TSP[u] && v > 0) scale("vol", v * TSP[u]); else if (/ct|count/.test(u) && v > 0) scale("n", v);
  }
  return size;
}
// amount: { kind, n } from parseAmount in app.js, or null for "to taste". Returns packs used (0.25 = a quarter), or null if it can't tell.
export function packUse(name, amount) {
  if (!amount || !(amount.n > 0)) return null;
  const size = packSize(name), k = amount.kind || "n";
  if (/^(can|jar|box|bottle|bag|package|pkg|packet|envelope|sleeve|loaf|bunch|head|container|tub)$/.test(k)) return Math.min(20, amount.n);
  const whole = size[k];
  return whole > 0 ? Math.min(20, amount.n / whole) : null;
}
