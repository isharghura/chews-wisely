// Local testing only: answers like SerpApi, from the practice reviews in fixtures/.
// Lets the whole app run (search, the live read, the page) without spending real requests.
//   node scripts/try/fake-source.mjs
// and in .dev.vars:  SERPAPI_KEY=test  and  SOURCE_URL=http://127.0.0.1:8793/search.json
import { readFileSync } from "node:fs";
import { createServer } from "node:http";

const fx = JSON.parse(readFileSync(new URL("../../fixtures/practice-ramen.json", import.meta.url), "utf8"));
const place = {
  title: fx.place.name, data_id: fx.place.dataId, type: fx.place.type, address: fx.place.address,
  rating: fx.place.rating, reviews: fx.place.reviews, gps_coordinates: { latitude: 45.42, longitude: -75.69 },
};
const asSerp = (r) => ({
  review_id: r.id, rating: r.rating, iso_date: r.date, snippet: r.text, images: r.images, likes: r.likes,
  user: { name: r.author }, link: `https://www.google.com/maps/reviews/${r.id}`,
});

// A dozen made-up places scattered around the point the map asks about, closer together when zoomed in.
const NAMES = [
  ["Practice Ramen House", "Ramen restaurant"], ["Test Kitchen Shawarma", "Shawarma restaurant"], ["Sample Street Diner", "Diner"],
  ["Placeholder Pizza", "Pizza restaurant"], ["Dry Run Dumplings", "Dumpling restaurant"], ["Mock Taco Stand", "Mexican restaurant"],
  ["Fixture Pho", "Vietnamese restaurant"], ["Dummy Dosa Corner", "South Indian restaurant"], ["Trial Burger Bar", "Hamburger restaurant"],
  ["Rehearsal Bakery Cafe", "Cafe"], ["Stand-in Sushi", "Sushi restaurant"], ["Example Jerk Hut", "Jamaican restaurant"],
];
function nearby(lat, lng, zoom) {
  const spread = 0.0045 * 2 ** (16 - zoom);
  return NAMES.map(([title, type], i) => {
    const turn = i * 2.4; // the golden angle, so they don't line up
    const out = spread * Math.sqrt((i + 0.5) / NAMES.length);
    const at = { latitude: lat + out * Math.cos(turn), longitude: lng + (out * Math.sin(turn)) / Math.cos((lat * Math.PI) / 180) };
    // The id comes from the rounded position, so asking about the same spot twice gives the same places.
    const id = i === 0 ? fx.place.dataId : `0x0:0x${(Math.abs(Math.round(at.latitude * 1e4) * 7919 + Math.round(at.longitude * 1e4) * 104729 + i) >>> 0).toString(16).padStart(8, "0")}`;
    return { title, type, data_id: id, address: `${10 + i * 7} Test St`, rating: 3.9 + (i % 9) / 10, reviews: 120 + i * 173, gps_coordinates: at, open_state: i === 5 ? "Temporarily closed" : "Open" };
  });
}

// A place's own page: the labels, hours and busy times the real one carries.
function details() {
  const day = (peak) => Array.from({ length: 12 }, (_, i) => ({ time: `${(i + 11) % 12 || 12}\u202f${i + 11 < 12 ? "AM" : "PM"}`, busyness_score: Math.round(peak * Math.exp(-((i - 8) ** 2) / 9)) }));
  const days = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
  return {
    title: fx.place.name, data_id: fx.place.dataId, price: "$$",
    hours: days.map((d) => ({ [d]: d === "monday" ? "Closed" : "11\u202fAM–11\u202fPM" })),
    extensions: [{ pets: ["Dogs allowed outside"] }, { offerings: ["Vegetarian options", "Vegan options", "Late-night food"] }, { atmosphere: ["Casual", "Cozy"] }],
    service_options: { outdoor_seating: true, dine_in: true, delivery: false },
    popular_times: { graph_results: Object.fromEntries(days.map((d, i) => [d, d === "monday" ? [] : day(55 + i * 7)])) },
  };
}

createServer((req, res) => {
  const q = new URL(req.url, "http://x").searchParams;
  let body = { error: "Unknown engine." };
  if (q.get("engine") === "google_maps") {
    if (q.get("data_cid")) body = { place_results: details() };
    else {
    const around = /^@(-?[\d.]+),(-?[\d.]+),(\d+)z$/.exec(q.get("ll") ?? "");
    if (q.get("q") === "restaurants" && around) body = { local_results: nearby(Number(around[1]), Number(around[2]), Number(around[3])) };
    else body = /nothing/i.test(q.get("q") ?? "") ? { error: "Google hasn't returned any results for this query." } : { local_results: [place] };
    }
  } else if (q.get("engine") === "google_maps_reviews") {
    // Two pages for "most relevant", one for "newest", like the real thing.
    const newest = q.get("sort_by") === "newestFirst";
    const second = !!q.get("next_page_token");
    const slice = newest ? fx.reviews.slice(0, 16) : second ? fx.reviews.slice(28) : fx.reviews.slice(8, 28);
    body = { topics: fx.topics, reviews: slice.map(asSerp), serpapi_pagination: newest || second ? {} : { next_page_token: "page2" } };
  }
  console.log(req.url.replace(/api_key=[^&]+/, "api_key=…"));
  // A real request takes a second or two.
  setTimeout(() => res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(body)), 900);
}).listen(8793, "127.0.0.1", () => console.log("fake review source on http://127.0.0.1:8793"));
