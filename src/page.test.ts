import assert from "node:assert/strict";
import { test } from "node:test";
import { answerHtml, cityOf, describe, esc, isCrawler, pathOf } from "./page.ts";
import type { Analysis, Dish, Place } from "./types.ts";

const place: Place = {
  cid: "411076ce3fe338c3", dataId: "0x4cce05:0x411076ce3fe338c3", name: "Elgin Street Diner", address: "374 Elgin St, Ottawa, ON K2P 1N1, Canada",
  type: "Diner", rating: 4.4, reviews: 5210, price: "$10–20", thumbnail: null, lat: 45.41, lng: -75.69, open: null,
};

const dish = (name: string, fans: number, more: Partial<Dish> = {}): Dish =>
  ({ name, fans, raves: 0, complaints: 0, mentions: fans, score: fans, why: "", quotes: [], photos: [], ...more }) as Dish;

const read = (more: Partial<Analysis> = {}): Analysis => ({
  version: 9, place, reviewsRead: 100, newest: "2026-11-02T00:00:00Z", oldest: "2024-01-01T00:00:00Z", verdict: "clear",
  dishes: [dish("Poutine", 31, { why: "Squeaky curds and a dark gravy." }), dish("Club sandwich", 12), dish("Milkshake", 9)],
  skip: [dish("Fish and chips", 1, { complaints: 4 })], tips: [{ text: "Open all night", count: 3 }],
  diets: "model", photos: [], createdAt: "2026-12-01T00:00:00Z", model: "m", ...more,
}) as Analysis;

test("the line for search results answers the question first", () => {
  const line = describe(read());
  assert.equal(line, "What to order at Elgin Street Diner in Ottawa: the poutine, praised in 31 of 100 Google reviews read. Then the club sandwich and the milkshake. Reviewers say to skip the fish and chips.");
});

test("the town isn't said twice when the name already has it", () => {
  const line = describe(read({ place: { ...place, name: "Riviera Ottawa" } }));
  assert.match(line, /^What to order at Riviera Ottawa: the poutine/);
});

test("a long line drops its extras instead of being cut mid-word", () => {
  const long = "Slow-braised beef short rib with roasted garlic mashed potato";
  const line = describe(read({ dishes: [dish(long, 20), dish(long + " two", 9), dish(long + " three", 8)] }));
  assert.ok(line.length <= 200, String(line.length));
  assert.match(line, /Google reviews read\.( Reviewers say to skip the fish and chips\.)?$/);
});

test("a place with no clear dish still gets a line", () => {
  assert.equal(describe(read({ dishes: [], skip: [] })), "What reviewers say about Elgin Street Diner in Ottawa, from 100 Google reviews.");
});

test("the town comes out of the address", () => {
  assert.equal(cityOf("374 Elgin St, Ottawa, ON K2P 1N1, Canada"), "Ottawa");
  assert.equal(cityOf("12 George St, Sydney NSW 2000, Australia"), "Sydney");
  assert.equal(cityOf("Ottawa"), null);
  assert.equal(cityOf(null), null);
});

test("the page names the pick, the rest in order, and what to skip", () => {
  const html = answerHtml(read());
  assert.match(html, /<h1>Elgin Street Diner<\/h1>/);
  assert.match(html, /<p class="label">Get the<\/p><h2>Poutine<\/h2>/);
  assert.match(html, /<div class="n">31<\/div><div class="of">of 100 reviews read praise it<\/div>/);
  assert.match(html, /<span class="pos">2<\/span>.*Club sandwich.*<span class="pos">3<\/span>.*Milkshake/s);
  assert.match(html, /Skip<\/h2>.*Fish and chips.*4 complaints, 1 fan/s);
  assert.match(html, /Open all night<span>3 reviews<\/span>/);
  assert.match(html, /100 of 5,210 Google reviews read · newest from Nov 2026/);
});

test("a side or a sauce isn't listed among the dishes unless it is the pick", () => {
  const html = answerHtml(read({ dishes: [dish("Poutine", 31), dish("Garlic sauce", 20, { extra: "sauce" } as Partial<Dish>), dish("Club sandwich", 12)] }));
  assert.doesNotMatch(html, /Garlic sauce/);
  assert.match(html, /<span class="pos">2<\/span>.*Club sandwich/s);
});

test("nothing a reviewer or a place name says can become markup", () => {
  const nasty = `<script>alert(1)</script>"><img src=x onerror=alert(1)>`;
  const html = answerHtml(
    read({
      place: { ...place, name: nasty, address: nasty, type: nasty },
      dishes: [dish(nasty, 5, { why: nasty, quotes: [{ text: nasty, author: nasty, rating: 5, date: null }] } as Partial<Dish>), dish(nasty, 2, { quotes: [{ text: nasty, author: "a", rating: 4, date: null }] } as Partial<Dish>)],
      skip: [dish(nasty, 0, { complaints: 2, quotes: [{ text: nasty, author: "a", rating: 1, date: null }] } as Partial<Dish>)],
      tips: [{ text: nasty, count: 1 }],
    }),
  );
  assert.doesNotMatch(html, /<script|<img src=x|onerror=alert\(1\)>/);
  assert.equal(esc(`<a href="x">&'`), "&lt;a href=&quot;x&quot;&gt;&amp;&#39;");
});

test("a place's page has one address, whatever the name looks like", () => {
  assert.equal(pathOf({ name: "Café Délice (Downtown)", cid: "abc123" }), "/r/cafe-delice-downtown-abc123");
});

test("search engines and link previews are told apart from people", () => {
  for (const agent of [
    "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
    "Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
    "Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)",
    "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
    "WhatsApp/2.23.20.0",
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36",
    "Mozilla/5.0 (compatible; Bytespider; spider-feedback@bytedance.com)",
    "curl/8.7.1",
    "",
    undefined,
  ]) assert.equal(isCrawler(agent), true, String(agent));
  for (const agent of [
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "Mozilla/5.0 (Linux; Android 13; CUBOT KINGKONG 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36",
    "Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0",
  ]) assert.equal(isCrawler(agent), false, agent);
});
