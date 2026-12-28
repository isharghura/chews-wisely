import assert from "node:assert/strict";
import { test } from "node:test";
import { adjusted, factsOf, inUsuals, spendOf, usualOf, valueOf, type Spend } from "./facts.ts";
import { localNow, openAt, stretches, zoneAt } from "./hours.ts";
import type { Review } from "./types.ts";

const review = (details: Record<string, string | number>): Review => ({ id: Math.random().toString(36), rating: 5, text: "x", date: null, author: "A", link: null, images: [], likes: 0, details });

test("what someone spent, from Google's wording", () => {
  assert.deepEqual(spendOf("CA$20–30"), { currency: "CA$", amount: 25 });
  assert.deepEqual(spendOf("$1–10"), { currency: "$", amount: 5.5 });
  assert.deepEqual(spendOf("CA$100+"), { currency: "CA$", amount: 100 });
  assert.deepEqual(spendOf("₹1,000–1,500"), { currency: "₹", amount: 1250 });
  assert.deepEqual(spendOf("10–20 €"), { currency: "€", amount: 15 });
  assert.equal(spendOf("no idea"), null);
});

test("reviewers' answers are boiled down, and thin ones are left out", () => {
  const reviews = [
    ...[5, 5, 4, 5, 3, 5].map((food) => review({ food, service: 4, atmosphere: 5 })),
    ...["CA$20–30", "CA$20–30", "CA$10–20", "CA$30–40", "CA$100+"].map((price_per_person) => review({ price_per_person })),
    ...["Quiet, easy to talk", "Quiet, easy to talk", "Moderate noise", "Very quiet", "Loud, but you can still talk"].map((noise_level) => review({ noise_level })),
    ...["No wait", "No wait", "Up to 10 min", "30-60 min"].map((wait_time) => review({ wait_time })),
    review({ parking_space: "Plenty of parking" }),
    review({ parking_space: "Not sure" }),
    review({ seating_type: "Indoor dining area, Outdoor patio / terrace" }),
  ];
  const f = factsOf(reviews);
  assert.deepEqual(f.food, { avg: 4.5, n: 6 });
  assert.deepEqual(f.service, { avg: 4, n: 6 });
  assert.deepEqual(f.spend, {
    currency: "CA$", typical: 25, label: "CA$20–30", n: 5,
    // The spread, cheapest first, for the little chart on the page.
    dist: [{ label: "CA$10–20", n: 1 }, { label: "CA$20–30", n: 2 }, { label: "CA$30–40", n: 1 }, { label: "CA$100+", n: 1 }],
    at: 1,
  });
  // Google's older, wider brackets and its newer, narrower ones turn up side by side. The narrow ones fold into the wide.
  const mixed = factsOf(["$20–30", "$30–50", "$30–40", "$40–50", "$50–100", "$70–80", "$100+"].map((price_per_person) => review({ price_per_person })));
  assert.deepEqual(mixed.spend?.dist, [{ label: "$20–30", n: 1 }, { label: "$30–50", n: 3 }, { label: "$50–100", n: 2 }, { label: "$100+", n: 1 }]);
  assert.equal(mixed.spend?.at, 1, "the middle answer is $30–50's bar");
  // Where the middle answer sits on its scale: second of five for noise, first of five for the wait.
  assert.deepEqual(f.noise, { answer: "Quiet, easy to talk", n: 2, of: 5, step: 1, steps: 5 });
  assert.deepEqual(f.wait, { answer: "No wait", n: 2, of: 4, step: 0, steps: 5 });
  assert.equal(f.parking, null, "one real answer is not enough");
  assert.equal(f.meal, null);
  assert.equal(f.patio, 1);
  // Nothing to go on gives nothing, not zeros.
  assert.deepEqual(factsOf([review({})]), { booking: null, dogs: { yes: 0, no: 0 }, worth: { yes: 0, no: 0 }, food: null, service: null, atmosphere: null, spend: null, noise: null, wait: null, parking: null, meal: null, patio: 0 });
});

test("the usual needs three places, and prices are measured against it", () => {
  const spend = (typical: number, currency = "CA$"): Spend => ({ currency, typical, label: "", n: 10 });
  assert.equal(usualOf([spend(25), spend(35)]), null);
  const usual = usualOf([spend(15), spend(25), spend(45), null, spend(30, "$")]);
  assert.deepEqual(usual, { currency: "CA$", amount: 25, places: 3 });
  assert.equal(inUsuals(spend(45), usual), 1.8);
  assert.equal(inUsuals(spend(15), usual), 0.6);
  assert.equal(inUsuals(spend(30, "$"), usual), null, "another currency can't be compared");
  // Same food score: the cheaper place is the better value. Twice the price costs half a star.
  assert.equal(valueOf(4.5, spend(25), usual), 4.5);
  assert.equal(valueOf(4.5, spend(50), usual), 4);
  assert.equal(valueOf(4.5, spend(12.5), usual), 5);
  assert.equal(valueOf(null, spend(25), usual), null);
  // Reviewers calling it good value lifts it a little, calling it pricey drops it. Two mentions hardly count.
  assert.equal(valueOf(4.5, spend(25), usual, { yes: 18, no: 6 }), 4.66);
  assert.equal(valueOf(4.5, spend(25), usual, { yes: 1, no: 9 }), 4.3);
  assert.equal(valueOf(4.5, spend(25), usual, { yes: 2, no: 0 }), 4.6);
});

test("a few glowing reviews don't beat thousands of good ones", () => {
  const few = adjusted(4.9, 12, 4.3)!;
  const many = adjusted(4.7, 3000, 4.3)!;
  assert.ok(many > few, `${many} should beat ${few}`);
  assert.equal(adjusted(null, 10, 4.3), null);
  assert.equal(adjusted(4.5, null, 4.3), 4.3);
});

test("opening hours as Google writes them", () => {
  assert.deepEqual(stretches("11\u202fAM–10\u202fPM"), [[660, 1320]]);
  assert.deepEqual(stretches("5–10 PM"), [[1020, 1320]]);
  assert.deepEqual(stretches("11 AM–2 PM, 5–9:30 PM"), [[660, 840], [1020, 1290]]);
  assert.deepEqual(stretches("5 PM–2 AM"), [[1020, 1560]]);
  assert.deepEqual(stretches("Open 24 hours"), [[0, 1440]]);
  assert.deepEqual(stretches("Closed"), []);
  assert.equal(stretches("By appointment"), null);

  const hours = { monday: "Closed", tuesday: "11 AM–10 PM", friday: "5 PM–2 AM", saturday: "Closed" };
  assert.equal(openAt(hours, 2, 12 * 60), true);
  assert.equal(openAt(hours, 2, 22 * 60), false);
  assert.equal(openAt(hours, 1, 12 * 60), false);
  assert.equal(openAt(hours, 6, 60), true, "1 AM Saturday is still Friday night");
  assert.equal(openAt(hours, 6, 3 * 60), false);
  assert.equal(openAt(hours, 3, 12 * 60), null, "no hours for Wednesday: say nothing");
  assert.equal(openAt(null, 2, 600), null);
});

test("a restaurant keeps the time of the town it's in, not the visitor's", () => {
  assert.equal(zoneAt(45.4149, -75.6881), "America/Toronto"); // Elgin Street, Ottawa
  assert.equal(zoneAt(25.8327, -80.1201), "America/New_York"); // Collins Ave, Miami Beach
  assert.equal(zoneAt(49.2827, -123.1207), "America/Vancouver");
  assert.equal(zoneAt(35.6595, 139.7005), "Asia/Tokyo");
  // Nine in the evening in Vancouver is midnight in Miami: a place there that shuts at ten is shut.
  const at = new Date("2026-12-29T05:00:00Z");
  const miami = localNow(zoneAt(25.8327, -80.1201)!, at)!;
  assert.deepEqual(miami, { day: 2, minute: 0 });
  assert.equal(openAt({ monday: "12–10 PM", tuesday: "12–10 PM" }, miami.day, miami.minute), false);
  // No spot, or nonsense for one: nothing to go on.
  assert.equal(zoneAt(null, null), null);
  assert.equal(zoneAt(200, 500), null);
});

test("the time where the visitor is", () => {
  const at = new Date("2026-12-28T01:30:00Z"); // Sunday evening in Ottawa
  assert.deepEqual(localNow("America/Toronto", at), { day: 0, minute: 20 * 60 + 30 });
  assert.deepEqual(localNow("Asia/Tokyo", at), { day: 1, minute: 10 * 60 + 30 });
  assert.equal(localNow("Not/AZone", at), null);
  assert.equal(localNow(undefined, at), null);
});

test("holiday notes on opening hours don't hide the hours", () => {
  assert.deepEqual(stretches("5\u202fPM–1\u202fAM (New Year's Eve hours)"), [[1020, 1500]]);
  assert.deepEqual(stretches("Closed (New Year's Day hours)"), []);
  assert.deepEqual(stretches("Open 24 hours (New Year's Eve might affect these hours)"), [[0, 1440]]);
  const hours = { thursday: "5 PM–1 AM (New Year's Eve hours)", friday: "Closed (New Year's Day hours)" };
  assert.equal(openAt(hours, 4, 23 * 60), true);
  assert.equal(openAt(hours, 5, 30), true); // half past midnight, still Thursday's night
  assert.equal(openAt(hours, 5, 12 * 60), false);
});

test("booking and dogs come from what reviewers wrote", () => {
  const r = (text: string, details: Record<string, string> = {}) => ({ id: text, rating: 5, text, date: "2026-12-01", author: "A", link: "", images: [], likes: 0, details });
  const f = factsOf([
    r("We brought our dog and the staff put out a water bowl.", { reservation: "Reservations recommended" }),
    r("Very dog-friendly patio.", { reservation: "Reservations recommended" }),
    r("Dogs are not allowed inside, fair enough.", { reservation: "Walk-ins only" }),
    r("The hot dog was great.", { reservation: "Not sure" }),
  ] as never);
  assert.deepEqual(f.booking, { answer: "Reservations recommended", n: 2, of: 3 });
  assert.deepEqual(f.dogs, { yes: 2, no: 1 });
  assert.equal(factsOf([r("Lovely.", { reservation: "Walk-ins only" })] as never).booking, null);
});

test("good value and pricey, as reviewers put it", () => {
  const r = (text: string) => ({ id: text, rating: 5, text, date: "2026-12-01", author: "A", link: "", images: [], likes: 0 });
  const f = factsOf([
    r("Amazing food, generous portions."),
    r("It's a little pricey, but the portions are huge."),
    r("Great value for money."),
    r("Honestly not worth the price."),
    r("The rib eye was decent but overpriced."),
    r("It wasn't really worth it."),
    r("Worth every penny."),
    r("I'd rather have smaller portions with better taste."),
    r("Lovely staff."),
  ] as never).worth;
  assert.deepEqual(f, { yes: 4, no: 4 });
});
