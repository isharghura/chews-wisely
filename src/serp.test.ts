import assert from "node:assert/strict";
import { test } from "node:test";
import { cidOf, parsePlaces, parseReviewPage } from "./serp.ts";
import { hoursOf, parseDetails } from "./serp.ts";

test("search results become places with a short id", () => {
  const places = parsePlaces({
    local_results: [
      {
        title: "BUDDIES COFFEE", data_id: "0x89c2590a:0xbc7a6231", rating: 4.9, reviews: 1291, type: "Coffee shop",
        address: "226 E 3rd St, New York, NY 10009", gps_coordinates: { latitude: 40.72, longitude: -73.98 }, thumbnail: "https://lh3.googleusercontent.com/x",
      },
      { title: "No id" },
      { title: "Same again", data_id: "0x89c2590a:0xbc7a6231" },
    ],
  });
  assert.equal(places.length, 1);
  assert.equal(places[0].cid, "bc7a6231");
  assert.equal(places[0].name, "BUDDIES COFFEE");
  assert.equal(places[0].lat, 40.72);
});

test("a search that matches one place exactly still gives a list", () => {
  const places = parsePlaces({ place_results: { title: "Joe's", data_id: "0x1:0xABCDEF12", type: ["Pizza restaurant"] } });
  assert.equal(places[0].cid, "abcdef12");
  assert.equal(places[0].type, "Pizza restaurant");
});

test("ids that aren't Google's are refused", () => {
  assert.equal(cidOf("0x89c2590a:0xbc7a6231"), "bc7a6231");
  assert.equal(cidOf("../../etc"), null);
});

test("review pages: words, photos, topics and the next page", () => {
  const page = parseReviewPage({
    topics: [{ keyword: "birria", mentions: 312, id: "/m/1" }],
    reviews: [
      { review_id: "a", rating: 5, iso_date: "2026-10-01T00:00:00Z", snippet: "The  birria\ntacos were \u201cunreal\u201d", images: ["https://x/1"], likes: 3, user: { name: "Ana" }, link: "https://maps/a" },
      { review_id: "b", rating: 4 },
      { review_id: "c", extracted_snippet: { original: "Bueno" }, user: {} },
    ],
    serpapi_pagination: { next_page_token: "tok" },
  });
  assert.equal(page.reviews.length, 2);
  assert.equal(page.reviews[0].text, 'The birria tacos were "unreal"');
  assert.deepEqual(page.reviews[0].images, ["https://x/1"]);
  assert.equal(page.reviews[1].author, "A reviewer");
  assert.deepEqual(page.topics, [{ keyword: "birria", mentions: 312 }]);
  assert.equal(page.next, "tok");
  assert.equal(parseReviewPage({}).next, null);
});

test("keeps the reviewer's own answers and the place's About labels", async () => {
  const { detailsOf, aboutOf } = await import("./serp.ts");
  assert.deepEqual(detailsOf({ food: 5, service: 4, recommended_dishes: " Chicken Plate,  Garlic Potatoes ", nested: { a: 1 }, empty: "" }), {
    food: 5, service: 4, recommended_dishes: "Chicken Plate, Garlic Potatoes",
  });
  assert.deepEqual(detailsOf(null), {});
  assert.deepEqual(
    aboutOf({ extensions: [{ offerings: ["Vegan options", "Halal food"] }, { pets: ["Dogs allowed outside"] }], service_options: { dine_in: true, delivery: false, outdoor_seating: true } }),
    { offerings: ["Vegan options", "Halal food"], pets: ["Dogs allowed outside"], service_options: ["dine in", "outdoor seating"] },
  );
});

test("a place's own page: labels, hours and how busy it gets", () => {
  const d = parseDetails(
    {
      place_results: {
        title: "Test Taqueria",
        price: "$$",
        hours: [{ monday: "Closed" }, { tuesday: "11\u202fAM–10\u202fPM" }],
        extensions: [{ pets: ["Dogs allowed"] }, { offerings: ["Vegan options", "Halal food"] }],
        service_options: { outdoor_seating: true, delivery: false },
        popular_times: {
          graph_results: {
            friday: [{ time: "6\u202fPM", busyness_score: 62 }, { time: "7\u202fPM", busyness_score: 100 }, { time: "8 PM", info: "Closed" }],
            sunday: "not a list",
          },
        },
      },
    },
    "2026-12-28T00:00:00Z",
  )!;
  assert.equal(d.price, "$$");
  assert.deepEqual(d.hours, { monday: "Closed", tuesday: "11\u202fAM–10\u202fPM" });
  assert.deepEqual(d.about, { pets: ["Dogs allowed"], offerings: ["Vegan options", "Halal food"], service_options: ["outdoor seating"] });
  assert.deepEqual(d.busy, { friday: [[18, 62], [19, 100]] });
  assert.equal(parseDetails({ local_results: [] }, "x"), null);
  // A search result words its hours differently.
  assert.deepEqual(hoursOf({ operating_hours: { Sunday: "Open 24 hours" } }), { sunday: "Open 24 hours" });
});
