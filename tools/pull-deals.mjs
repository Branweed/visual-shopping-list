// Pulls this week's store flyer deals into deals.json, which Breezy List loads by itself.
// Runs on GitHub Actions (free for this public repo), see .github/workflows/pull-deals.yml.
//  - Market Basket: read from its own Weekly Flyer page, every department.
//  - Other Fall River stores: read from Flipp's flyer search (the service behind most stores' online flyers).
// Everything read is treated as data. A store that fails is skipped and the others still save.
import fs from "node:fs";
import crypto from "node:crypto";

const POSTAL = process.env.DEALS_POSTAL || "02720";   // Fall River, MA
const OUT = process.env.DEALS_OUT || "deals.json";
const sleep = ms => new Promise(r => setTimeout(r, ms));
const clip = (s, n) => String(s == null ? "" : s).replace(/\s+/g, " ").trim().slice(0, n);
const log = (...a) => console.log("[deals]", ...a);

// Checked in this order, so "garlic bread" is bakery and "peanut butter" is pantry.
const KINDS = [
  ["household", /\b(paper towels?|toilet|tissues?|detergent|soap|dish|trash bags?|foil|diapers?|wipes|shampoo|toothpaste|oxi ?clean|stain|bleach|cleaner|batter(y|ies)|bird|feeder|seed cake|dog|cat|pet|litter|lightbulbs?|candles?)\b/i],
  ["pantry", /\b(peanut butter|soups?|sauces?|cereal|broth|stock|mac(aroni)? (&|and) cheese|tuna|beans)\b/i],
  ["seafood", /\b(salmon|shrimp|cod|haddock|tilapia|fish|scallops?|lobster|crab|clams?|mussels?|pollock|swordfish|seafood|sushi)\b/i],
  ["meat", /\b(chicken|beef|steaks?|roast|pork|ham|turkey|sausages?|bacon|ribs?|chops?|ground|burgers?|lamb|veal|wings?|drumsticks?|thighs?|breasts?|tenderloins?|loin|brisket|meatballs|hot dogs?|franks|kielbasa|chourico|linguica|pepperoni|salami|bologna|nuggets|tenders)\b/i],
  ["eggs", /\beggs?\b/i],
  ["bakery", /\b(bread|rolls?|bagels?|muffins?|brioche|cakes?|pies?|cookies|donuts?|croissants?|buns|pastr(y|ies)|bakery)\b/i],
  ["frozen", /\b(frozen|ice cream|pizza|waffles|popsicles?)\b/i],
  ["dairy", /\b(milk|cheeses?|yogurts?|butter|cream|sour cream|cottage|creamer)\b/i],
  ["produce", /\b(apples?|bananas?|berries|blackberries|blueberries|strawberries|raspberries|grapes|oranges?|clementines?|mandarins?|lemons?|limes?|pears?|melon|pineapples?|avocados?|potato(es)?|onions?|carrots?|celery|lettuce|salad|spinach|kale|broccoli|cauliflower|peppers?|tomato(es)?|cucumbers?|squash|zucchini|mushrooms?|corn|cabbage|garlic|produce)\b/i],
  ["drinks", /\b(soda|juices?|water|coffee|tea|kombucha|drinks?|cola|seltzers?|beer|wine|wines|mixers?|ale|lager|vodka)\b/i],
  ["snacks", /\b(chips|crackers|snacks?|candy|chocolates?|popcorn|pretzels|nuts|macarons|bars)\b/i],
  ["pantry", /\b(pasta|rice|flour|sugar|oil|oats|jelly|vegetables|canned|spices?|ketchup|mustard|mayo|salsa|tortillas?|hummus|noodles)\b/i]
];
// These Market Basket departments are always right; the others only help when the name says nothing.
const DEPT_KIND = { meat: "meat", seafood: "seafood", sushi: "seafood", produce: "produce", "beer & wine": "drinks",
  bakery: "bakery", "dairy & frozen foods": "dairy", grocery: "pantry", delicatessen: "meat", "cheese shoppe": "dairy" };
const SURE_DEPTS = new Set(["meat", "seafood", "sushi", "produce", "beer & wine"]);
function guessKind(text, dept) {
  const dk = String(dept || "").toLowerCase();
  if (SURE_DEPTS.has(dk)) return DEPT_KIND[dk];
  for (const [k, re] of KINDS) if (re.test(text)) return k;
  return DEPT_KIND[dk] || "other";
}

// "5.99" · "9.99 lb." · "99¢ lb." · "2 for $4" · "5 for $5" · "$1.29/lb" · "BOGO"
function parsePrice(raw) {
  const t = clip(raw, 60).toLowerCase();
  if (!t) return null;
  const perLb = /\blbs?\b|\/\s*lb|per pound/.test(t);
  let m = t.match(/(\d+)\s*(?:for|\/)\s*\$?\s*(\d+(?:\.\d{1,2})?)/);
  if (m) { const n = +m[1], tot = +m[2]; if (n > 0 && tot > 0) return { price: Math.round(tot / n * 100) / 100, unit: perLb ? "lb" : "each", note: `${n} for $${tot % 1 ? tot.toFixed(2) : tot}` }; }
  m = t.match(/(\d+)\s*¢/);
  if (m) return { price: +m[1] / 100, unit: perLb ? "lb" : "each", note: "" };
  m = t.match(/\$?\s*(\d+(?:\.\d{1,2})?)/);
  if (m) return { price: +m[1], unit: perLb ? "lb" : "each", note: "" };
  if (/bogo|buy one|buy 1/.test(t)) return { price: null, unit: "", note: "BOGO" };
  return null;
}
const isDay = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ""));
function dayOf(s) {
  if (!s) return "";
  const d = new Date(s);
  return isNaN(d) ? "" : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/* ---------- Market Basket ---------- */
async function marketBasket() {
  const { chromium } = await import("playwright");
  const browser = await chromium.launch();
  const page = await browser.newPage({ userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 9 Pro XL) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36" });
  const out = [];
  let ends = "";
  try {
    await page.goto("https://www.shopmarketbasket.com/weekly-flyer/", { waitUntil: "networkidle", timeout: 60000 });
    const range = await page.evaluate(() => [...document.querySelectorAll("h2")].map(h => h.textContent.trim()).find(t => /\d{4}\s*-\s*\w+ \d{1,2}, \d{4}/.test(t)) || "");
    const endTxt = (range.split("-")[1] || "").trim();
    ends = dayOf(endTxt);
    const sel = page.locator("select").first();
    const depts = (await sel.locator("option").allTextContents()).map(s => s.trim()).filter(Boolean);
    log("Market Basket departments:", depts.join(", "), "| ends", ends || "?");
    for (const dept of depts) {
      if (/featured|loading/i.test(dept)) continue;            // the same items show in their own departments
      try {
        await sel.selectOption({ label: dept });
        await page.waitForLoadState("networkidle", { timeout: 30000 }).catch(() => {});
        await sleep(1500);
        for (let i = 0; i < 40; i++) {                  // keep pressing Load More until it's gone
          const more = page.getByRole("link", { name: /load more/i });
          if (!(await more.count()) || !(await more.first().isVisible())) break;
          await more.first().click();
          await page.waitForLoadState("networkidle", { timeout: 30000 }).catch(() => {});
          await sleep(800);
        }
        const items = await page.evaluate(() => [...document.querySelectorAll("li")]
          .filter(li => li.querySelectorAll("h2").length >= 2 && /add to list/i.test(li.textContent))
          .map(li => {
            const hs = [...li.querySelectorAll("h2")].map(h => h.textContent.trim());
            const ps = [...li.querySelectorAll("p")].map(p => p.textContent.trim()).filter(Boolean);
            const save = ps.findIndex(p => /^save$/i.test(p));
            return { name: hs[0], price: hs[1], details: ps.filter((p, i) => i !== save && i !== save + 1).join(" · "), save: save >= 0 ? ps[save + 1] || "" : "" };
          }));
        log(`  ${dept}: ${items.length}`);
        for (const it of items) {
          const p = parsePrice(it.price);
          if (!it.name || !p) continue;
          out.push({ item: clip(it.name, 80), price: p.price, unit: p.unit, kind: guessKind(it.name + " " + it.details, dept),
            note: clip([p.note, it.details, it.save ? "save " + it.save : ""].filter(Boolean).join(" · "), 60), store: "Market Basket", ends });
        }
      } catch (e) { log(`  ${dept} failed:`, e.message); }
    }
  } finally { await browser.close(); }
  return out;
}

/* ---------- Other stores, from Flipp's flyer search ---------- */
const FLIPP_STORES = [
  ["Stop & Shop", /^stop\s*&?\s*shop/i], ["Shaw's", /^shaw'?s/i], ["Aldi", /^aldi/i], ["Price Rite", /^price\s*rite/i],
  ["Walmart", /^walmart/i], ["Target", /^target/i], ["BJ's", /^bj'?s/i]
];
const TERMS = ["chicken", "beef", "ground beef", "steak", "pork", "ham", "turkey", "sausage", "bacon", "hot dogs", "salmon", "shrimp", "fish",
  "eggs", "milk", "cheese", "butter", "yogurt", "bread", "rice", "pasta", "pasta sauce", "potatoes", "onions", "apples", "bananas", "berries",
  "grapes", "oranges", "lettuce", "broccoli", "carrots", "tomatoes", "beans", "soup", "cereal", "peanut butter", "frozen vegetables", "pizza",
  "tortillas", "coffee", "juice", "chips"];
async function flipp() {
  const out = [], seen = new Set();
  let ok = 0;
  for (const q of TERMS) {
    try {
      const url = `https://backflipp.wishabi.com/flipp/items/search?locale=en-us&postal_code=${POSTAL}&q=${encodeURIComponent(q)}`;
      const r = await fetch(url, { headers: { "User-Agent": "BreezyList-deals/1.0 (personal family meal planner)", Accept: "application/json" } });
      if (!r.ok) { log(`  flipp "${q}": HTTP ${r.status}`); await sleep(1500); continue; }
      const j = await r.json();
      ok++;
      const items = Array.isArray(j) ? j : Array.isArray(j.items) ? j.items : [];
      for (const it of items) {
        const merchant = String(it.merchant_name || it.merchant || "");
        const store = (FLIPP_STORES.find(([, re]) => re.test(merchant)) || [])[0];
        if (!store) continue;
        const id = it.flyer_item_id || it.id || `${merchant}|${it.name}`;
        if (seen.has(id)) continue;
        seen.add(id);
        const priceTxt = [it.pre_price_text, it.current_price != null ? String(it.current_price) : it.price_text, it.post_price_text].filter(Boolean).join(" ");
        let p = parsePrice(priceTxt);
        if (!p && it.current_price != null) p = { price: +it.current_price, unit: "each", note: "" };
        if (!p || !it.name) continue;
        out.push({ item: clip(it.name, 80), price: p.price, unit: p.unit, kind: guessKind(it.name, ""),
          note: clip([p.note, it.sale_story].filter(Boolean).join(" · "), 60), store, ends: dayOf(it.valid_to) });
      }
    } catch (e) { log(`  flipp "${q}" failed:`, e.message); }
    await sleep(700);
  }
  log(`Flipp: ${ok}/${TERMS.length} searches answered, ${out.length} deals`);
  return out;
}

/* ---------- put it together ---------- */
const results = [];
for (const [name, fn] of [["Market Basket", marketBasket], ["Flipp", flipp]]) {
  try { const d = await fn(); log(`${name}: ${d.length} deals`); results.push(...d); }
  catch (e) { log(`${name} failed:`, e.message); }
}
const today = dayOf(new Date());
const deals = [];
const keys = new Set();
for (const d of results) {
  if (d.ends && d.ends < today) continue;
  if (d.price != null && !(d.price > 0 && d.price < 1000)) continue;
  const k = `${d.store}|${d.item.toLowerCase()}|${d.price}`;
  if (keys.has(k)) continue;
  keys.add(k);
  deals.push({ ...d, ends: isDay(d.ends) ? d.ends : "" });
}
if (!deals.length) { log("No deals found; keeping the old deals.json"); process.exit(0); }
const stores = [...new Set(deals.map(d => d.store))].map(name => {
  const mine = deals.filter(d => d.store === name);
  return { name, count: mine.length, ends: mine.map(d => d.ends).filter(Boolean).sort()[0] || "" };
});
const hash = crypto.createHash("sha1").update(JSON.stringify(deals)).digest("hex").slice(0, 12);
let old = null;
try { old = JSON.parse(fs.readFileSync(OUT, "utf8")); } catch (e) {}
if (old && old.hash === hash) { log("No change since the last pull"); process.exit(0); }
fs.writeFileSync(OUT, JSON.stringify({ updated: new Date().toISOString(), postal: POSTAL, hash, stores, deals }, null, 0) + "\n");
log(`Saved ${deals.length} deals from ${stores.map(s => `${s.name} (${s.count})`).join(", ")}`);
