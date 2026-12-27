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

createServer((req, res) => {
  const q = new URL(req.url, "http://x").searchParams;
  let body = { error: "Unknown engine." };
  if (q.get("engine") === "google_maps") {
    body = /nothing/i.test(q.get("q") ?? "") ? { error: "Google hasn't returned any results for this query." } : { local_results: [place] };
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
