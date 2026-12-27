import assert from "node:assert/strict";
import { test } from "node:test";
import { rankReviews } from "./analyze.ts";
import { asObject, categoryCandidates, grounded, groupNames, parseTagged, plain, type Ask } from "./tag.ts";
import type { Place, Review } from "./types.ts";

const place: Place = { cid: "abc123", dataId: "0x1:0xabc123", name: "Test Taqueria", address: "1 Main St", type: "Mexican restaurant", rating: 4.6, reviews: 900, price: null, thumbnail: null, lat: null, lng: null };

test("JSON is found inside whatever the model wraps it in", () => {
  assert.deepEqual(asObject('Sure!\n```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(asObject({ a: 1 }), { a: 1 });
  assert.equal(asObject("no json"), null);
});

test("tagged reviews: bad indexes, vague names and junk tips are dropped", () => {
  const out = parseTagged(
    {
      reviews: [
        { i: 22, items: [{ name: "birria tacos", feel: "love", quote: "q", course: "main" }, { name: "food", feel: "love", quote: "", course: "main" }], tip: "Cash only, ATM next door" },
        { i: 99, items: [{ name: "flan", feel: "love", quote: "", course: "dessert" }] },
        { i: 23, items: [{ name: "horchata", feel: "wow", quote: 5, course: "beverage" }], tip: "none" },
      ],
    },
    22,
    22,
  );
  assert.deepEqual(out.tagged.map((t) => [t.review, t.name, t.feel, t.course]), [[22, "birria tacos", "love", "main"], [23, "horchata", "like", "other"]]);
  assert.deepEqual(out.tips, [{ review: 22, text: "Cash only, ATM next door" }]);
});

test("our copy has no em dashes or shouting", () => {
  assert.equal(plain("Crisp \u2014 and rich!"), "Crisp, and rich.");
});

test("grouping ignores names the model made up, used twice, or put in the wrong group", async () => {
  const names = [
    { key: "birria taco", shown: "birria tacos", count: 9 },
    { key: "birria", shown: "birria", count: 5 },
    { key: "al pastor taco", shown: "al pastor tacos", count: 4 },
    { key: "taco", shown: "tacos", count: 3 },
    { key: "burrito", shown: "burritos", count: 2 },
    { key: "karaage", shown: "karaage", count: 2 },
  ];
  // Only "tacos" heads two longer names, so only it may be called a category.
  assert.deepEqual(categoryCandidates(names).map((n) => n.shown), ["tacos"]);
  const ask: Ask = async (_system, user) => {
    assert.ok(user.includes('of these names only: "tacos"'));
    return {
      same: [
        { name: "Birria Tacos", names: ["birria tacos (9)", "Birria", "karaage", "quesadilla"] },
        { name: "Tacos", names: ["birria", "tacos", "al pastor tacos"] },
      ],
      categories: ["tacos", "burritos", "soup"],
    };
  };
  assert.deepEqual(await groupNames(ask, place, names), [
    { name: "Tacos", keys: ["taco"], generic: true, course: null },
    { name: "Birria tacos", keys: ["birria taco", "birria"], generic: false, course: null },
  ]);
});

test("spelling variants may be joined, unrelated names may not", async () => {
  const ask: Ask = async () => ({ same: [{ name: "Pad Thai", names: ["pad thai", "phad thai", "pad see ew"] }], categories: [] });
  const groups = await groupNames(ask, place, [
    { key: "pad thai", shown: "pad thai", count: 6 },
    { key: "phad thai", shown: "phad thai", count: 2 },
    { key: "pad see ew", shown: "pad see ew", count: 2 },
  ]);
  assert.deepEqual(groups, [{ name: "Pad thai", keys: ["pad thai", "phad thai"], generic: false, course: null }]);
});

test("a tip has to come from the review it is pinned to", () => {
  assert.equal(grounded("Bring cash, no cards accepted", "Great tacos. Cash only FYI."), true);
  assert.equal(grounded("Go early.", "The matcha soft serve is so good I came back the next day."), false);
});

test("the whole read, with a stand-in for the model", async () => {
  const reviews: Review[] = [
    "The birria tacos were crisp and the consomme was rich. Cash only.",
    "Get the birria taco, trust me. Long line on weekends.",
    "Birria tacos are the reason to come.",
    "The flan was silky and not too sweet.",
    "Flan was great. Horchata too sweet for me.",
    "Tacos were good.",
    "The al pastor tacos were decent.",
  ].map((text, i) => ({ id: `r${i}`, rating: 5, text, date: "2026-11-01T00:00:00Z", author: `P${i}`, link: null, images: [], likes: 0 }));

  const ask: Ask = async (system, user) => {
    if (system.startsWith("You read")) {
      return JSON.stringify({
        reviews: [
          { i: 0, items: [{ name: "birria tacos", feel: "love", quote: "The birria tacos were crisp", course: "main" }], tip: "Cash only" },
          { i: 1, items: [{ name: "birria taco", feel: "love", quote: "Get the birria taco, trust me", course: "main" }], tip: "Long line on weekends" },
          { i: 2, items: [{ name: "birria tacos", feel: "love", quote: "Birria tacos are the reason to come", course: "main" }] },
          { i: 3, items: [{ name: "flan", feel: "love", quote: "The flan was silky", course: "dessert" }] },
          { i: 4, items: [{ name: "flan", feel: "like", quote: "Flan was great", course: "dessert" }, { name: "horchata", feel: "bad", quote: "Horchata too sweet for me", course: "drink" }] },
          { i: 5, items: [{ name: "tacos", feel: "like", quote: "Tacos were good", course: "main" }] },
          { i: 6, items: [{ name: "al pastor tacos", feel: "like", quote: "al pastor tacos were decent", course: "main" }] },
        ],
      });
    }
    if (system.startsWith("You tidy")) {
      assert.ok(user.includes("- birria tacos (3)"));
      return { same: [], categories: ["tacos"] };
    }
    if (system.startsWith("You summarise")) return { tips: [{ text: "Bring cash", ids: [1] }, { text: "Expect a line on weekends", ids: [2] }] };
    return { why: [{ id: 1, text: "Crisp shells and a rich consomme for dipping \u2014 the reason people come." }] };
  };

  const a = await rankReviews(place, reviews, [{ keyword: "birria", mentions: 120 }], { ask, model: "test", now: Date.parse("2026-12-01") });
  assert.equal(a.reviewsRead, 7);
  // "tacos" heads two longer names here, so the model may call it a category, and it steps aside.
  assert.deepEqual(a.dishes.map((d) => d.name), ["Birria tacos", "Flan", "Al pastor tacos"]);
  assert.equal(a.dishes[0].fans, 3);
  assert.equal(a.dishes[0].google?.mentions, 120);
  assert.equal(a.dishes[0].why, "Crisp shells and a rich consomme for dipping, the reason people come.");
  assert.equal(a.dishes[0].quotes[0].author.startsWith("P"), true);
  assert.equal(a.verdict, "clear");
  assert.deepEqual(a.tips.map((t) => t.text), ["Bring cash", "Expect a line on weekends"]);
  assert.deepEqual(a.forTwo, { start: null, mains: ["Birria tacos"], finish: "Flan" });
});
