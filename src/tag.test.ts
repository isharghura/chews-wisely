import assert from "node:assert/strict";
import { test } from "node:test";
import { rankReviews, TAGS_VERSION, type Tags } from "./analyze.ts";
import { asObject, grounded, OutForToday, parseTagged, plain, tagReviews, type Ask } from "./tag.ts";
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
    if (system.startsWith("You summarise")) return { tips: [{ text: "Bring cash", ids: [1] }, { text: "Expect a line on weekends", ids: [2] }] };
    return { why: [{ id: 1, text: "Crisp shells and a rich consomme for dipping \u2014 the reason people come." }] };
  };

  const a = await rankReviews(place, reviews, [{ keyword: "birria", mentions: 120 }], { ask, model: "test", now: Date.parse("2026-12-01") });
  assert.equal(a.reviewsRead, 7);
  // "tacos" sits inside two longer names, so it is a family and not a dish of its own.
  assert.deepEqual(a.dishes.map((d) => d.name), ["Birria tacos", "Flan", "Al pastor tacos"]);
  assert.equal(a.dishes[0].fans, 3);
  // Its praise is kept, beside the family's leading dish.
  assert.deepEqual(a.dishes[0].general, { name: "tacos", fans: 1 });
  assert.equal(a.dishes[0].google?.mentions, 120);
  assert.equal(a.dishes[0].why, "Crisp shells and a rich consomme for dipping, the reason people come.");
  assert.equal(a.dishes[0].quotes[0].author.startsWith("P"), true);
  assert.equal(a.verdict, "clear");
  assert.deepEqual(a.tips.map((t) => t.text), ["Bring cash", "Expect a line on weekends"]);
  assert.deepEqual(a.forTwo, { start: null, mains: ["Birria tacos"], finish: "Flan" });
});

const few: Review[] = ["The birria tacos were crisp.", "Birria tacos again, so good.", "The flan was silky."].map((text, i) => ({
  id: `r${i}`, rating: 5, text, date: "2026-11-01T00:00:00Z", author: `P${i}`, link: null, images: [], likes: 0,
}));

test("when the model's daily allowance is gone, the read stops and says so", async () => {
  let calls = 0;
  const ask: Ask = async () => {
    calls++;
    throw new Error("AiError: you have used up your daily free allocation of 10,000 neurons (code 4006)");
  };
  await assert.rejects(() => tagReviews(ask, place, few), OutForToday);
  assert.equal(calls, 1, "no retry: it can't work until tomorrow");
  // Any other failure is still an ordinary one.
  await assert.rejects(() => rankReviews(place, few, [], { ask: async () => { throw new Error("timeout"); }, model: "test" }), /couldn't be read/);
});

test("with tags kept from an earlier read, counting again needs no model", async () => {
  const tags: Tags = {
    v: TAGS_VERSION,
    tagged: [
      { review: 0, name: "birria tacos", feel: "love", quote: "The birria tacos were crisp", course: "main" },
      { review: 1, name: "birria tacos", feel: "love", quote: "Birria tacos again, so good", course: "main" },
      { review: 2, name: "flan", feel: "love", quote: "The flan was silky", course: "dessert" },
    ],
    tips: [], tipList: [{ text: "Bring cash", count: 2 }], read: 3,
  };
  let calls = 0;
  let kept = 0;
  const ask: Ask = async () => (calls++, { why: [] });
  const fits = { "birria taco": { vegetarian: "n" as const }, flan: { vegetarian: "y" as const, dairy: "n" as const } };
  const a = await rankReviews(place, few, [], { ask, model: "test", tags, onTags: () => void kept++, whys: { "birria taco": "Crisp shells.", flan: "Silky." }, fits });
  assert.equal(calls, 0);
  assert.equal(a.diets, "model");
  // Kept notes go past the name rules again: birria is meat, and a vegetarian dish with dairy isn't vegan.
  assert.deepEqual(a.dishes.map((d) => d.fits), [
    { vegetarian: "n", vegan: "n", pescatarian: "n" },
    { vegetarian: "y", dairy: "n", vegan: "n", pescatarian: "y", pork: "y" },
  ]);

  // A count from before diets existed asks once, about the dishes, and nothing else.
  const asked: string[] = [];
  const diets: Ask = async (system) => (asked.push(system.slice(0, 12)), { dishes: [{ id: 1, meat: "yes" }, { id: 2, meat: "no", fish: "no", dairy: "yes" }] });
  const b = await rankReviews(place, few, [], { ask: diets, model: "test", tags, whys: { "birria taco": "Crisp shells.", flan: "Silky." } });
  assert.deepEqual(asked, ["You know how"]);
  assert.equal(b.dishes[1].fits?.dairy, "n");
  assert.equal(b.dishes[1].fits?.vegan, "n");
  assert.equal(kept, 0, "nothing new to keep");
  assert.deepEqual(a.dishes.map((d) => [d.name, d.fans, d.why]), [["Birria tacos", 2, "Crisp shells."], ["Flan", 1, "Silky."]]);
  assert.deepEqual(a.tips, [{ text: "Bring cash", count: 2 }]);

  // A first read hands its tags over to be kept, grouped tips included.
  let got: Tags | null = null;
  const first: Ask = async (system) =>
    system.startsWith("You read")
      ? { reviews: tags.tagged.map((t) => ({ i: t.review, items: [{ name: t.name, feel: t.feel, quote: t.quote, course: t.course }] })) }
      : { why: [], tips: [] };
  await rankReviews(place, few, [], { ask: first, model: "test", onTags: (t) => void (got = t) });
  assert.equal(got!.read, 3);
  assert.deepEqual(got!.tipList, []);
  assert.equal(got!.tagged.length, 3);
});
