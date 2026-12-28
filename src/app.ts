import { Hono, type Context } from "hono";
import { analyze, TAGS_VERSION, VERSION, type Fetched, type Progress } from "./analyze.ts";
import { fromName } from "./diet.ts";
import { now, type Bindings } from "./env.ts";
import { adjusted, inUsuals, summarize, SUMMARY_VERSION, usualOf, valueOf, type Summary, type Usual } from "./facts.ts";
import { follow, linkIn, mapsLink, readLink } from "./link.ts";
import { dayName, localNow, openAt, stretches, zoneAt } from "./hours.ts";
import { box, metres, ringFor, snap, spot, walkMinutes, type Ring, type Spot } from "./geo.ts";
import { placesAround, searchPlaces, SourceError } from "./serp.ts";
import { answerHtml, describe, esc, isCrawler, lowerFirst, pathOf } from "./page.ts";
import { OutForToday, outForToday, type Ask } from "./tag.ts";
import { clean, dishKey, fold, looseLike, nameHas, slug, words } from "./text.ts";
import type { Analysis, Dish, Place } from "./types.ts";

const app = new Hono<{ Bindings: Bindings }>();
type C = Context<{ Bindings: Bindings }>;

const DAY = 86_400_000;
const HOUR = DAY / 24;
const FRESH = 30 * DAY; // how long a read of a restaurant is trusted
const SEARCH_FRESH = 14 * DAY;
const DAILY_LOOKUPS = 6; // new restaurants one visitor can have read in a day
const DAILY_SEARCHES = 40;
const DAILY_AREAS = 12; // "restaurants around here" lookups one visitor can set off in a day
const DAILY_LINKS = 40; // Google Maps share links one visitor can have followed in a day
const AREA_FRESH = 14 * DAY;
const KNOWN_FOR = 90 * DAY; // a place nobody has come across in this long may have closed
const KEEP_FOR_READS = 30; // requests the map leaves alone, so reading a restaurant still works late in the month
const CALLS_PER_LOOKUP = 3;
// How far "around here" goes when working out the usual price, in metres. Wider only if the first is too thin.
const USUAL_REACH = [2000, 5000];
const RECHECK = 20 * 60; // seconds before asking the model again whether its daily allowance is back
const DEFAULT_CAP = 240; // of SerpApi's free 250 a month
const DEFAULT_MODEL = "@cf/mistralai/mistral-small-3.1-24b-instruct";
// The diet question goes to a model that thinks before it answers. The one above is quick at reading
// reviews but called falafel meat and poutine vegetarian. This costs about 80 neurons a restaurant.
const DIET_MODEL = "@cf/openai/gpt-oss-20b";
/** Diet notes from before this count were too easy on allergies, so they are asked again instead of carried over. */
const FITS_SINCE = 6;

// ---------- Limits

const month = () => now().slice(0, 7);
const today = () => now().slice(0, 10);

/** A stand-in for the visitor that changes daily and can't be turned back into an IP address. */
async function visitor(c: C): Promise<string> {
  const ip = c.req.header("CF-Connecting-IP") ?? "local";
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${today()}:${ip}`));
  return [...new Uint8Array(hash).slice(0, 8)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function used(db: D1Database, bucket: string, who: string): Promise<number> {
  const row = await db.prepare("SELECT n FROM usage WHERE bucket = ? AND who = ?").bind(bucket, who).first<{ n: number }>();
  return row?.n ?? 0;
}

async function bump(db: D1Database, bucket: string, who: string, by = 1): Promise<void> {
  if (by <= 0) return;
  await db
    .prepare("INSERT INTO usage (bucket, who, n) VALUES (?, ?, ?) ON CONFLICT (bucket, who) DO UPDATE SET n = n + excluded.n")
    .bind(bucket, who, by)
    .run();
}

const source = (env: Bindings) => ({ key: env.SERPAPI_KEY, url: env.SOURCE_URL });
const cap = (env: Bindings) => Number(env.SERP_MONTHLY_CAP) || DEFAULT_CAP;
const callsLeft = async (env: Bindings) => cap(env) - (await used(env.DB, `source:${month()}`, "all"));

const fail = (c: C, status: 400 | 403 | 404 | 429 | 502 | 503, error: string, message: string) => c.json({ error, message }, status);

// ---------- Counting what happens
// The site can only read so many new places, and without this there is no way to tell how often
// that gets in someone's way. So each day keeps one number per kind of thing: answers shown,
// places read, and each time somebody was turned away and why. They are counts and nothing else:
// no visitor, no place, no search words. `npm run tally` prints them.

/** A search engine reading the site isn't a visitor, and must never set off a read. */
const crawler = (c: C) => isCrawler(c.req.header("User-Agent"));

function tally(c: C, what: string) {
  if (crawler(c)) return;
  c.executionCtx.waitUntil(bump(c.env.DB, `tally:${today()}`, what).catch(() => {}));
}

function sourceFailure(c: C, e: unknown) {
  if (e instanceof SourceError) {
    if (e.code === "no_key") return fail(c, 503, "off", e.message);
    if (e.code === "quota") return fail(c, 429, "budget", e.message);
  }
  console.error("source", e);
  return fail(c, 502, "source", "Couldn't reach Google Maps reviews just now. Try again in a minute.");
}

// ---------- Search

const num = (v: unknown) => {
  const n = typeof v === "string" && v.trim() ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : null;
};

/** Where the visitor says they are, or failing that Cloudflare's guess from the connection. */
function whereabouts(c: C): Spot | null {
  const cf = (c.req.raw as Request & { cf?: { latitude?: string; longitude?: string } }).cf;
  return spot(num(c.req.query("lat")), num(c.req.query("lng"))) ?? spot(num(cf?.latitude), num(cf?.longitude));
}

/** Statements that save what a search found. `listed` marks places that came from looking around a spot. */
function savePlaces(db: D1Database, places: Place[], t: string, listed: 0 | 1): D1PreparedStatement[] {
  return places.map((p) =>
    db
      .prepare(
        "INSERT INTO places (cid, data_id, name, json, seen_at, lat, lng, listed) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (cid) DO UPDATE SET data_id = excluded.data_id, name = excluded.name, json = excluded.json, seen_at = excluded.seen_at, lat = excluded.lat, lng = excluded.lng, listed = MAX(places.listed, excluded.listed)",
      )
      .bind(p.cid, p.dataId, p.name, JSON.stringify(p), t, p.lat, p.lng, listed),
  );
}

async function topDishes(db: D1Database, cids: string[]): Promise<Map<string, string | null>> {
  if (!cids.length) return new Map();
  const { results } = await db
    .prepare(`SELECT cid, top_dish FROM analyses WHERE cid IN (${cids.map(() => "?").join(",")})`)
    .bind(...cids)
    .all<{ cid: string; top_dish: string | null }>();
  return new Map(results.map((r) => [r.cid, r.top_dish]));
}

app.get("/api/search", async (c) => {
  const q = clean(c.req.query("q") ?? "").slice(0, 80);
  if (q.length < 2) return c.json({ places: [] });

  // Results lean toward where the visitor is.
  const near = whereabouts(c);
  const key = `${fold(q)}|${near ? `${near.lat.toFixed(1)},${near.lng.toFixed(1)}` : ""}`;

  let places: Place[] | null = null;
  const saved = await c.env.DB.prepare("SELECT json, created_at FROM searches WHERE key = ?").bind(key).first<{ json: string; created_at: string }>();
  if (saved && Date.now() - Date.parse(saved.created_at) < SEARCH_FRESH) places = JSON.parse(saved.json);
  if (places) tally(c, "search:saved");

  if (!places) {
    if (!c.env.SERPAPI_KEY) return fail(c, 503, "off", "Search isn't switched on yet.");
    const who = await visitor(c);
    if ((await used(c.env.DB, `search:${today()}`, who)) >= DAILY_SEARCHES) {
      tally(c, "search:slow_down");
      return fail(c, 429, "slow_down", "That's a lot of searching for one day. Come back tomorrow.");
    }
    if ((await callsLeft(c.env)) < 1) {
      tally(c, "search:budget");
      return fail(c, 429, "budget", "This month's free lookups are used up. Places already read still work.");
    }

    let spent = 0;
    try {
      places = await searchPlaces(source(c.env), q, near, () => spent++);
    } catch (e) {
      return sourceFailure(c, e);
    } finally {
      c.executionCtx.waitUntil(bump(c.env.DB, `source:${month()}`, "all", spent));
    }
    const t = now();
    await c.env.DB.batch([
      c.env.DB.prepare("INSERT OR REPLACE INTO searches (key, json, created_at) VALUES (?, ?, ?)").bind(key, JSON.stringify(places), t),
      c.env.DB.prepare("INSERT INTO usage (bucket, who, n) VALUES (?, ?, 1) ON CONFLICT (bucket, who) DO UPDATE SET n = n + 1").bind(`search:${today()}`, who),
      ...savePlaces(c.env.DB, places, t, 0),
    ]);
    tally(c, "search");
  }

  const tops = await topDishes(c.env.DB, places.map((p) => p.cid));
  return c.json({
    places: places.map((p) => ({ ...p, slug: `${slug(p.name)}-${p.cid}`, read: tops.has(p.cid), topDish: tops.get(p.cid) ?? null })),
  });
});

// ---------- A pasted Google Maps link
// Says which place the link is for. A place we already know opens straight away. For one we don't,
// the answer is the name and spot the link gives, and the page searches with those: the search is
// what brings back the place's details, and it knows to open the one this link meant.

app.post("/api/link", async (c) => {
  const body = (await c.req.json().catch(() => null)) as { text?: unknown } | null;
  const given = linkIn(typeof body?.text === "string" ? body.text.slice(0, 2000) : "");
  const kind = given && mapsLink(given);
  const instead = "Type the restaurant's name instead.";
  if (!given || !kind) return fail(c, 400, "not_maps", `That isn't a Google Maps link. ${instead}`);

  let long = given;
  if (kind === "short") {
    // A share link doesn't say where it goes. Asking Google is free, but it is still us asking, so it's rationed.
    const who = await visitor(c);
    if ((await used(c.env.DB, `link:${today()}`, who)) >= DAILY_LINKS) return fail(c, 429, "slow_down", `That's a lot of links for one day. ${instead}`);
    c.executionCtx.waitUntil(bump(c.env.DB, `link:${today()}`, who));
    const to = await follow(given);
    if (!to) return fail(c, 502, "link", `Couldn't open that link. ${instead}`);
    long = to;
  }

  const { cid, name, at } = readLink(long);
  const id = cid && validCid(cid) ? cid : null;
  if (id) {
    const known = await c.env.DB.prepare("SELECT name FROM places WHERE cid = ?").bind(id).first<{ name: string }>();
    if (known) return c.json({ slug: `${slug(known.name)}-${id}` });
  }
  if (!name) return fail(c, 404, "no_place", `That link doesn't say which place it is. ${instead}`);
  return c.json({ q: clean(name).slice(0, 80), cid: id, at: at ? `${at.lat.toFixed(4)},${at.lng.toFixed(4)}` : null });
});

// ---------- Around a spot: what the map shows

const areaKey = (at: Spot, ring: Ring) => {
  const g = snap(at, ring);
  return `area:${ring.minutes}:${g.lat},${g.lng}`;
};

// ---------- Summaries: the few numbers about a read place that lists and the place page share

const parseSummary = (json: string | null): Summary | null => {
  try {
    const s = json ? (JSON.parse(json) as Summary) : null;
    return s?.v === SUMMARY_VERSION ? s : null;
  } catch {
    return null;
  }
};

/** Builds a place's summary from what is already saved (its read and its reviews) and keeps it. No model, no requests. */
async function buildSummary(db: D1Database, cid: string): Promise<Summary | null> {
  const [a, r] = await db.batch<{ json: string }>([
    db.prepare("SELECT json FROM analyses WHERE cid = ?").bind(cid),
    db.prepare("SELECT json FROM reviews WHERE cid = ?").bind(cid),
  ]);
  if (!a.results[0]) return null;
  try {
    const s = summarize(JSON.parse(a.results[0].json) as Analysis, r.results[0] ? (JSON.parse(r.results[0].json) as Fetched).reviews : []);
    await db.prepare("UPDATE analyses SET summary = ? WHERE cid = ?").bind(JSON.stringify(s), cid).run();
    return s;
  } catch {
    return null;
  }
}

/** What a meal for one typically costs within a couple of kilometres, from the places read so far. */
async function usualAround(db: D1Database, at: Spot): Promise<Usual | null> {
  const widest = USUAL_REACH.at(-1)!;
  const b = box(at, widest);
  const { results } = await db
    .prepare(
      "SELECT a.cid, a.summary, p.lat, p.lng FROM analyses a JOIN places p ON p.cid = a.cid WHERE p.lat BETWEEN ? AND ? AND p.lng BETWEEN ? AND ? LIMIT 300",
    )
    .bind(b.south, b.north, b.west, b.east)
    .all<{ cid: string; summary: string | null; lat: number; lng: number }>();
  const found = [];
  let built = 0;
  for (const r of results) {
    const away = metres(at, r);
    if (away > widest) continue;
    // A read from before summaries existed gets one now, a few per request.
    const s = parseSummary(r.summary) ?? (built++ < 4 ? await buildSummary(db, r.cid) : null);
    found.push({ away, spend: s?.facts.spend });
  }
  for (const reach of USUAL_REACH) {
    const usual = usualOf(found.filter((f) => f.away <= reach).map((f) => f.spend));
    if (usual) return { ...usual, km: reach / 1000 };
  }
  return null;
}

/** Places we already know inside the ring, nearest first, with what is needed to sort them. Costs nothing. */
async function known(db: D1Database, at: Spot, ring: Ring, clock: { day: number; minute: number } | null, usual: Usual | null) {
  const b = box(at, ring.metres);
  const { results } = await db
    .prepare(
      "SELECT p.json, a.top_dish, a.cid AS read, a.summary FROM places p LEFT JOIN analyses a ON a.cid = p.cid WHERE p.lat BETWEEN ? AND ? AND p.lng BETWEEN ? AND ? AND p.seen_at > ? AND (p.listed = 1 OR a.cid IS NOT NULL) LIMIT 400",
    )
    .bind(b.south, b.north, b.west, b.east, new Date(Date.now() - KNOWN_FOR).toISOString())
    .all<{ json: string; top_dish: string | null; read: string | null; summary: string | null }>();

  const inside = [];
  for (const r of results) {
    const p = JSON.parse(r.json) as Place;
    if (p.lat === null || p.lng === null || /permanently closed/i.test(p.open ?? "")) continue;
    const m = metres(at, { lat: p.lat, lng: p.lng });
    if (m <= ring.metres) inside.push({ p, m, row: r });
  }
  inside.sort((x, y) => x.m - y.m).splice(40);

  // A read from before summaries existed gets one now. A few per request, so the first visit isn't slow.
  let built = 0;
  const summaries = new Map<string, Summary | null>();
  for (const { p, row } of inside) {
    if (!row.read) continue;
    let s = parseSummary(row.summary);
    if (!s && built < 4) {
      built++;
      s = await buildSummary(db, p.cid);
    }
    summaries.set(p.cid, s);
  }

  const rated = inside.map((x) => x.p.rating).filter((x): x is number => x !== null);
  const average = rated.length ? rated.reduce((a, b) => a + b, 0) / rated.length : 4.2;
  const counts = inside.map((x) => x.p.reviews ?? 0).sort((a, b) => a - b);
  const typical = counts[Math.floor((counts.length - 1) / 2)] ?? 0;
  // How much a rating has to prove itself depends on the neighbourhood. Downtown a place needs hundreds of reviews to be trusted, in a village a few dozen.
  const weight = Math.min(300, Math.max(30, typical / 4));

  return inside.map(({ p, m, row }) => {
    const s = summaries.get(p.cid) ?? null;
    const closed = /temporarily closed/i.test(p.open ?? "");
    return {
      cid: p.cid, slug: `${slug(p.name)}-${p.cid}`, name: p.name, address: p.address, type: p.type, rating: p.rating, reviews: p.reviews,
      thumbnail: p.thumbnail, lat: p.lat, lng: p.lng, closed,
      // Worked out from the week's hours and the time where the pin is. Google's "open now" from the day we looked would be stale.
      open: closed || !clock ? null : openAt(p.hours, clock.day, clock.minute),
      read: !!row.read, topDish: row.top_dish, metres: Math.round(m), walk: walkMinutes(m),
      overall: adjusted(p.rating, p.reviews, average, weight),
      spend: s?.facts.spend?.label ?? null,
      usuals: inUsuals(s?.facts.spend, usual),
      value: valueOf(s?.facts.food?.avg ?? p.rating, s?.facts.spend, usual, s?.facts.worth),
      dishes: s ? s.dishes.map((d) => ({ ...d, read: s.read })) : [],
    };
  });
}

async function nearAnswer(c: C, at: Spot, ring: Ring, note?: string) {
  const key = areaKey(at, ring);
  const row = await c.env.DB.prepare("SELECT created_at FROM searches WHERE key = ?").bind(key).first<{ created_at: string }>();
  const zone = (c.req.raw as Request & { cf?: { timezone?: string } }).cf?.timezone;
  const usual = await usualAround(c.env.DB, at);
  return c.json({
    at,
    ring: ring.minutes,
    usual,
    // One clock for the whole ring: the one at the pin. The visitor may be looking at another city.
    places: await known(c.env.DB, at, ring, localNow(zoneAt(at.lat, at.lng) ?? zone), usual),
    // Whether Google has been asked about this spot lately. If not, the list is only what we happen to know.
    looked: !!row && Date.now() - Date.parse(row.created_at) < AREA_FRESH,
    canLook: !!c.env.SERPAPI_KEY,
    note: note ?? null,
  });
}

app.get("/api/near", async (c) => {
  const at = whereabouts(c);
  if (!at) return c.json({ at: null, places: [], looked: false, canLook: !!c.env.SERPAPI_KEY, note: null });
  return nearAnswer(c, at, ringFor(Number(c.req.query("ring"))));
});

// Asks Google what restaurants are around the pin. This is the part that spends a request.
app.post("/api/near", async (c) => {
  const at = spot(num(c.req.query("lat")), num(c.req.query("lng")));
  if (!at) return fail(c, 400, "no_spot", "Move the pin to where you want to look.");
  const ring = ringFor(Number(c.req.query("ring")));
  const key = areaKey(at, ring);
  const env = c.env;

  const row = await env.DB.prepare("SELECT created_at FROM searches WHERE key = ?").bind(key).first<{ created_at: string }>();
  if (row && Date.now() - Date.parse(row.created_at) < AREA_FRESH) return nearAnswer(c, at, ring);

  if (!env.SERPAPI_KEY) return fail(c, 503, "off", "Search isn't switched on yet.");
  const who = await visitor(c);
  if ((await used(env.DB, `area:${today()}`, who)) >= DAILY_AREAS) {
    tally(c, "area:slow_down");
    return nearAnswer(c, at, ring, "That's all the looking around for one day. These are the places already known here.");
  }
  if ((await callsLeft(env)) <= KEEP_FOR_READS) {
    tally(c, "area:budget");
    return nearAnswer(c, at, ring, "This month's free lookups are nearly gone, so the map can only show places it already knows.");
  }

  let spent = 0;
  let places: Place[];
  try {
    places = await placesAround(source(env), snap(at, ring), ring.zoom, () => spent++);
  } catch (e) {
    return sourceFailure(c, e);
  } finally {
    c.executionCtx.waitUntil(bump(env.DB, `source:${month()}`, "all", spent));
  }
  const t = now();
  await env.DB.batch([
    env.DB.prepare("INSERT OR REPLACE INTO searches (key, json, created_at) VALUES (?, ?, ?)").bind(key, JSON.stringify(places.map((p) => p.cid)), t),
    env.DB.prepare("INSERT INTO usage (bucket, who, n) VALUES (?, ?, 1) ON CONFLICT (bucket, who) DO UPDATE SET n = n + 1").bind(`area:${today()}`, who),
    ...savePlaces(env.DB, places, t, 1),
  ]);
  tally(c, "area");
  return nearAnswer(c, at, ring);
});

// ---------- One restaurant

type Stored = {
  place: Place | null;
  analysis: Analysis | null;
  /** The reviews behind it are old enough to fetch again. */
  stale: boolean;
  /** We still hold reviews fresh enough to count again without asking the source. */
  kept: boolean;
  /** The last count, when it was done the old way. Its "why" lines are still good. */
  previous: Analysis | null;
};

async function load(db: D1Database, cid: string): Promise<Stored> {
  const [p, a, r] = await db.batch<{ json: string; created_at?: string; fetched_at?: string }>([
    db.prepare("SELECT json FROM places WHERE cid = ?").bind(cid),
    db.prepare("SELECT json, created_at FROM analyses WHERE cid = ?").bind(cid),
    db.prepare("SELECT fetched_at FROM reviews WHERE cid = ?").bind(cid),
  ]);
  let analysis = a.results[0] ? (JSON.parse(a.results[0].json) as Analysis) : null;
  // Counted before diets existed: the dish names alone still rule plenty out.
  if (analysis && !analysis.diets) for (const d of [...analysis.dishes, ...(analysis.skip ?? [])]) d.fits ??= fromName(d.name);
  const place = p.results[0] ? (JSON.parse(p.results[0].json) as Place) : (analysis?.place ?? null);
  const stale = !!analysis && Date.now() - Date.parse(a.results[0].created_at!) > FRESH;
  const kept = !!r.results[0] && Date.now() - Date.parse(r.results[0].fetched_at!) < FRESH;
  // Counted the old way, and the reviews are still here: count again, it costs nothing.
  // Same when the diet question failed last time, though not more than once an hour.
  const dietsOwed = analysis?.diets === "names" && Date.now() - Date.parse(a.results[0].created_at!) > HOUR;
  let previous: Analysis | null = null;
  if (analysis && (analysis.version !== VERSION || dietsOwed) && kept) {
    previous = analysis;
    analysis = null;
  }
  return { place, analysis, stale, kept, previous };
}

async function keptReviews(db: D1Database, cid: string): Promise<Fetched | null> {
  const row = await db.prepare("SELECT json FROM reviews WHERE cid = ?").bind(cid).first<{ json: string }>();
  try {
    return row ? (JSON.parse(row.json) as Fetched) : null;
  } catch {
    return null;
  }
}

const validCid = (s: string) => /^[0-9a-f]{6,20}$/.test(s);

app.get("/api/place/:cid", async (c) => {
  const cid = c.req.param("cid");
  if (!validCid(cid)) return fail(c, 404, "unknown_place", "Can't find that place.");
  const { place, analysis, stale, kept } = await load(c.env.DB, cid);
  if (!place) return fail(c, 404, "unknown_place", "Can't find that place. Search for it by name.");
  const running = !analysis && !!(await c.env.DB.prepare("SELECT 1 FROM running WHERE cid = ? AND started_at > ?").bind(cid, Date.now() - 120_000).first());
  if (analysis) tally(c, "answer");
  return c.json({ place, analysis, stale, running, canRead: kept || !!c.env.SERPAPI_KEY, ...(analysis ? await about(c, place) : {}) });
});

/** Today's hours as Google words them, and whether the place is open right now, by the clock on its own wall. */
function hoursNow(c: C, place: Place) {
  // The visitor's time zone only stands in when we don't know where the place is.
  const clock = localNow(zoneAt(place.lat, place.lng) ?? (c.req.raw as Request & { cf?: { timezone?: string } }).cf?.timezone);
  // Google's flag for a place that has shut for now beats its usual hours.
  if (!clock || !place.hours || /\b(temporarily|permanently) closed\b/i.test(place.open ?? "")) return null;
  const on = (day: number) => Object.entries(place.hours!).find(([k]) => k.toLowerCase() === dayName(day))?.[1];
  const today = on(clock.day);
  if (!today) return null;
  // The same hours as minutes after midnight, so the page can draw the day. A place still open
  // from last night shows as a stretch that starts at midnight.
  const spans = stretches(today);
  const late = (stretches(on(clock.day - 1) ?? "") ?? []).filter(([, to]) => to > 1440).map(([, to]) => [0, to - 1440]);
  return { open: openAt(place.hours, clock.day, clock.minute), today, spans: spans ? [...late, ...spans] : null, minute: clock.minute };
}

/** What goes beside a read on the place's page: reviewers' answers, today's hours, and its price against the usual around it. */
async function about(c: C, place: Place, fresh?: Summary) {
  const db = c.env.DB;
  let summary = fresh ?? null;
  if (!summary) {
    const row = await db.prepare("SELECT summary FROM analyses WHERE cid = ?").bind(place.cid).first<{ summary: string | null }>();
    summary = parseSummary(row?.summary ?? null) ?? (await buildSummary(db, place.cid));
  }
  const at = spot(place.lat, place.lng);
  const usual = at ? await usualAround(db, at) : null;
  return { facts: summary?.facts ?? null, usual, usuals: inUsuals(summary?.facts.spend, usual), hours: hoursNow(c, place), spot: place.lat !== null && place.lng !== null ? { lat: place.lat, lng: place.lng } : null };
}

function askWith(env: Bindings, model: string): Ask {
  return async (system, user, schema, maxTokens, attempt = 0) => {
    const out = await env.AI.run(model as Parameters<Ai["run"]>[0], {
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      response_format: { type: "json_schema", json_schema: schema },
      max_tokens: maxTokens,
      // Low for steady answers. A retry gets more room to land somewhere else.
      temperature: attempt ? 0.5 : 0.1,
      // The gpt-oss models think first. A little is plenty here, and it's what the tokens go on.
      ...(/gpt-oss/.test(model) ? { reasoning: { effort: "low" } } : { repetition_penalty: 1.1 }),
    } as never);
    // Some models answer in "response", others the way OpenAI's do.
    const o = out as { response?: unknown; choices?: { message?: { content?: unknown } }[] };
    return o?.response ?? o?.choices?.[0]?.message?.content ?? out;
  };
}

// ---------- The model's daily allowance
// When it runs out we note the time. For the next while visitors are told straight away, with
// nothing spent. After that, one tiny question finds out whether it is back. The reset is meant
// to be at midnight UTC but can lag, which is why this asks instead of trusting the clock.

const markOut = (db: D1Database) =>
  db
    .prepare("INSERT INTO usage (bucket, who, n) VALUES ('ai:out', 'at', ?) ON CONFLICT (bucket, who) DO UPDATE SET n = excluded.n")
    .bind(Math.floor(Date.now() / 1000))
    .run()
    .catch(() => {});

async function modelIsOut(env: Bindings, model: string): Promise<boolean> {
  const since = await used(env.DB, "ai:out", "at");
  if (!since) return false;
  if (Date.now() / 1000 - since < RECHECK) return true;
  try {
    await env.AI.run(model as Parameters<Ai["run"]>[0], { messages: [{ role: "user", content: "ok" }], max_tokens: 1 } as never);
  } catch (e) {
    if (outForToday(e)) {
      await markOut(env.DB);
      return true;
    }
    // Some other hiccup: let the read try, it has its own retries.
  }
  await env.DB.prepare("DELETE FROM usage WHERE bucket = 'ai:out'").run().catch(() => {});
  return false;
}

// Reads a restaurant's reviews. Answers with one JSON object per line: progress, then the result.
app.post("/api/place/:cid/read", async (c) => {
  const cid = c.req.param("cid");
  if (!validCid(cid)) return fail(c, 404, "unknown_place", "Can't find that place.");
  const env = c.env;
  const { place, analysis, stale, kept, previous } = await load(env.DB, cid);
  if (!place) return fail(c, 404, "unknown_place", "Can't find that place. Search for it by name.");
  if (analysis && !stale) return c.json({ done: true, analysis, ...(await about(c, place)) });
  // The page asks for a read as soon as it opens on a place without one. A crawler that runs the
  // page like a browser would spend the month's lookups that way, so it gets what's here or nothing.
  if (crawler(c)) {
    const have = analysis ?? previous;
    return have ? c.json({ done: true, analysis: have, ...(await about(c, place)) }) : fail(c, 403, "robot", "New places are read for people, not for programs. Places already read are open to all.");
  }

  // Reviews we already hold can be counted again for free. Only a fresh fetch is rationed.
  const saved = kept && !stale ? await keptReviews(env.DB, cid) : null;
  // The model's daily allowance is gone: don't spend requests on reviews nobody can read today.
  // A place whose tags we kept doesn't need the model, so it can still be counted.
  const model = env.AI_MODEL || DEFAULT_MODEL;
  if (saved?.tags?.v !== TAGS_VERSION && (await modelIsOut(env, model))) {
    // A count done the old way beats a closed door. The next visit after the model is back counts it again.
    tally(c, previous ? "read:out:old" : "read:out");
    if (previous) return c.json({ done: true, analysis: previous, ...(await about(c, place)) });
    return fail(c, 429, "out", new OutForToday().message);
  }
  const who = await visitor(c);
  if (!saved) {
    if (!env.SERPAPI_KEY) return fail(c, 503, "off", "Search isn't switched on yet.");
    if ((await used(env.DB, `read:${today()}`, who)) >= DAILY_LOOKUPS) {
      tally(c, "read:slow_down");
      return fail(c, 429, "slow_down", `You can have ${DAILY_LOOKUPS} new places read a day. Places already read are always open.`);
    }
    if ((await callsLeft(env)) < CALLS_PER_LOOKUP) {
      tally(c, "read:budget");
      return fail(c, 429, "budget", "This month's free lookups are used up. Places already read still work.");
    }
  }

  // Only one read of a place at a time. A second visitor waits for the first one's result.
  const mine = await env.DB.prepare(
    "INSERT INTO running (cid, started_at) VALUES (?, ?) ON CONFLICT (cid) DO UPDATE SET started_at = excluded.started_at WHERE running.started_at < ? RETURNING cid",
  )
    .bind(cid, Date.now(), Date.now() - 120_000)
    .first();
  if (!mine) return c.json({ running: true }, 202);

  const { readable, writable } = new TransformStream();
  const writer = writable.getWriter();
  const enc = new TextEncoder();
  // Not awaited: if the visitor leaves, the read still finishes and is saved for the next one.
  const send = (o: object) => void writer.write(enc.encode(JSON.stringify(o) + "\n")).catch(() => {});

  let spent = 0;
  const job = (async () => {
    try {
      // Adding tags to reviews we already hold must not make them look newly fetched.
      let held: Fetched | null = saved;
      const keep = (f: Fetched, fresh: boolean) =>
        ((held = f), fresh
          ? env.DB.prepare("INSERT OR REPLACE INTO reviews (cid, json, fetched_at) VALUES (?, ?, ?)").bind(cid, JSON.stringify(f), now())
          : env.DB.prepare("UPDATE reviews SET json = ? WHERE cid = ?").bind(JSON.stringify(f), cid)
        ).run().then(() => {});
      const whys: Record<string, string> = {};
      if (saved) for (const d of previous?.dishes ?? []) if (d.why) whys[dishKey(d.name)] = d.why;
      // Diet notes carry over the same way, but only ones the model had a say in.
      const fits: Record<string, Dish["fits"]> = {};
      if (saved && previous?.diets === "model" && previous.version >= FITS_SINCE) for (const d of [...previous.dishes, ...previous.skip]) if (d.fits) fits[dishKey(d.name)] = d.fits;
      const result = await analyze(place, { source: source(env), ask: askWith(env, model), askDiets: askWith(env, env.DIET_MODEL || DIET_MODEL), spend: () => spent++, model, saved, keep, whys, fits }, (p: Progress) => send(p));
      const summary = summarize(result, held?.reviews ?? []);
      await env.DB.batch([
        env.DB.prepare("INSERT OR REPLACE INTO analyses (cid, json, top_dish, created_at, summary) VALUES (?, ?, ?, ?, ?)").bind(
          cid, JSON.stringify(result), result.dishes[0]?.name ?? null, result.createdAt, JSON.stringify(summary),
        ),
        // Only a fresh fetch counts against the visitor's day.
        env.DB.prepare("INSERT INTO usage (bucket, who, n) VALUES (?, ?, ?) ON CONFLICT (bucket, who) DO UPDATE SET n = n + excluded.n").bind(`read:${today()}`, who, saved ? 0 : 1),
      ]);
      tally(c, saved ? "recount" : "read");
      send({ done: true, analysis: result, ...(await about(c, place, summary).catch(() => ({}))) });
    } catch (e) {
      console.error("read", cid, e);
      if (e instanceof OutForToday) {
        // Remember it, so the next visitor is told before anything is spent.
        await markOut(env.DB);
        tally(c, previous ? "read:out:old" : "read:out");
        if (previous) send({ done: true, analysis: previous, ...(await about(c, place).catch(() => ({}))) });
        else send({ error: "out", message: e.message });
        return;
      }
      const message =
        e instanceof SourceError && e.code === "quota" ? e.message
        : e instanceof SourceError ? "Couldn't reach Google Maps reviews just now. Try again in a minute."
        : e instanceof Error && /couldn't be read/.test(e.message) ? e.message
        : "Something went wrong reading the reviews. Try again in a minute.";
      tally(c, "read:failed");
      send({ error: "failed", message });
    } finally {
      await Promise.allSettled([
        env.DB.prepare("DELETE FROM running WHERE cid = ?").bind(cid).run(),
        bump(env.DB, `source:${month()}`, "all", spent),
      ]);
      await writer.close().catch(() => {});
    }
  })();
  c.executionCtx.waitUntil(job);

  return new Response(readable, {
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" },
  });
});

// ---------- Lists of places that have been read

const dishesOf = (summary: string | null) => (parseSummary(summary)?.dishes ?? []).map((d) => ({ name: d.name, fits: d.fits }));

/** A read place as a list shows it: who it is and its pick, with the diet notes so the page can name the dish that fits whoever is looking. */
const readRow = (p: Place, r: { top_dish: string | null; summary: string | null }) => ({
  cid: p.cid, slug: `${slug(p.name)}-${p.cid}`, name: p.name, address: p.address, type: p.type, thumbnail: p.thumbnail, topDish: r.top_dish,
  dishes: dishesOf(r.summary),
});

// Read places whose name holds what is being typed, nearest first. Shown under the search box as
// you type. Nothing is asked of Google or the model, so these cost nothing and open at once.
app.get("/api/suggest", async (c) => {
  const typed = words(clean(c.req.query("q") ?? "").slice(0, 80)).slice(0, 5);
  if (typed.join("").length < 2) return c.json({ places: [] });
  const { results } = await c.env.DB.prepare(
    `SELECT a.top_dish, a.summary, p.json FROM analyses a JOIN places p ON p.cid = a.cid WHERE a.top_dish IS NOT NULL AND ${typed.map(() => "p.name LIKE ?").join(" AND ")} LIMIT 40`,
  )
    .bind(...typed.map(looseLike))
    .all<{ top_dish: string; summary: string | null; json: string }>();
  const at = whereabouts(c);
  const away = (p: Place) => (at && p.lat !== null && p.lng !== null ? metres(at, { lat: p.lat, lng: p.lng }) : Infinity);
  const places = results
    .map((r) => ({ p: JSON.parse(r.json) as Place, r }))
    .filter(({ p }) => nameHas(p.name, typed))
    // Two branches of one name: the closer one is the likelier. With nowhere to measure from, the better known.
    .sort((x, y) => away(x.p) - away(y.p) || (y.p.reviews ?? 0) - (x.p.reviews ?? 0))
    .slice(0, 5)
    .map(({ p, r }) => readRow(p, r));
  // Private: the order depends on where the visitor is.
  return c.json({ places }, 200, { "Cache-Control": "private, max-age=120" });
});

// What others have had read lately, near the visitor. These open instantly and cost nothing.
// A spot the visitor's own phone sent is trusted to 50 km. Cloudflare's guess from the connection
// can be a city or two out, so it gets a wider net. With neither, there's nothing near to show.
app.get("/api/recent", async (c) => {
  const said = spot(num(c.req.query("lat")), num(c.req.query("lng")));
  const at = said ?? whereabouts(c);

  // The places this phone already lists, so their pick and diet notes can be brought up to date.
  const cids = [...new Set((c.req.query("cids") ?? "").split(",").filter(validCid))].slice(0, 50);
  const known: Record<string, object> = {};
  if (cids.length) {
    const { results } = await c.env.DB.prepare(
      `SELECT a.cid, a.top_dish, a.summary, p.json FROM analyses a JOIN places p ON p.cid = a.cid WHERE a.cid IN (${cids.map(() => "?").join(",")})`,
    )
      .bind(...cids)
      .all<{ cid: string; top_dish: string | null; summary: string | null; json: string }>();
    for (const r of results) known[r.cid] = { topDish: r.top_dish, type: (JSON.parse(r.json) as Place).type, dishes: dishesOf(r.summary) };
  }

  let places: object[] = [];
  if (at) {
    const reach = said ? 50_000 : 150_000;
    const b = box(at, reach);
    const { results } = await c.env.DB.prepare(
      "SELECT a.top_dish, a.summary, p.json FROM analyses a JOIN places p ON p.cid = a.cid WHERE a.top_dish IS NOT NULL AND p.lat BETWEEN ? AND ? AND p.lng BETWEEN ? AND ? ORDER BY a.created_at DESC LIMIT 24",
    )
      .bind(b.south, b.north, b.west, b.east)
      .all<{ top_dish: string; summary: string | null; json: string }>();
    places = results
      .map((r) => ({ p: JSON.parse(r.json) as Place, r }))
      .filter(({ p }) => p.lat !== null && p.lng !== null && metres(at, { lat: p.lat, lng: p.lng }) <= reach)
      .slice(0, 8)
      .map(({ p, r }) => readRow(p, r));
  }
  // Private: the answer depends on where the visitor is.
  return c.json({ places, known, searchOn: !!c.env.SERPAPI_KEY }, 200, { "Cache-Control": "private, max-age=60" });
});

// ---------- A place's page: the same page, with the answer written into it
// A read place goes out with its title, a line for search results, the answer as HTML and the
// answer as data. Everything else under /r/ is marked as not worth a search engine's time.

app.get("/r/:slug", async (c) => {
  const page = await c.env.ASSETS.fetch(new URL("/", c.req.url));
  const origin = new URL(c.req.url).origin;
  const cid = c.req.param("slug").split("-").pop() ?? "";
  const add = (html: string) => ({ element: (e: Element) => void e.append(html, { html: true }) });
  /** Nothing here to find by searching: the made-up example, a place nobody has read, an address that leads nowhere. */
  const thin = (status: 200 | 404) =>
    new HTMLRewriter().on("head", add('<meta name="robots" content="noindex">')).transform(new Response(page.body, { status, headers: page.headers }));

  if (!validCid(cid)) return thin(c.req.param("slug") === "sample" ? 200 : 404);
  let stored: Stored;
  try {
    stored = await load(c.env.DB, cid);
  } catch {
    return page;
  }
  const { place } = stored;
  if (!place) return thin(404);
  // A count done the old way is still a true answer. It is what the page says until someone opens
  // it and sets off the new count, and a search engine never does that.
  const analysis = stored.analysis ?? stored.previous;
  // The answer also goes out as data, the same thing /api/place would say, so whoever opens the
  // link sees the dish without waiting on a second request.
  const data = stored.analysis ?? (crawler(c) ? stored.previous : null);
  let sent: string | null = null;
  if (data) {
    try {
      // `at` is when this was put together. The page won't use a copy the browser has kept for long.
      const all = { at: Date.now(), place, analysis: data, stale: stored.stale, running: false, canRead: stored.kept || !!c.env.SERPAPI_KEY, ...(await about(c, place)) };
      // "<" is written the long way, so nothing in a review can close the script tag it sits in.
      sent = JSON.stringify(all).replace(/</g, "\\u003c");
      tally(c, "answer");
    } catch {
      // The page asks for it instead.
    }
  }
  const top = analysis?.dishes[0];
  const title = top ? `At ${place.name}, get the ${lowerFirst(top.name)}` : `What to order at ${place.name}`;
  const card = top
    ? `Praised in ${top.fans + (top.general?.fans ?? 0)} of ${analysis!.reviewsRead} reviews read. The full ranking, photos and what to skip, on Chews Wisely.`
    : "The dish to get, why, and how many people back it. On Chews Wisely.";
  const image = top?.photos[0]?.url ?? new URL("/static/og.png", c.req.url).href;
  const set = (value: string) => ({ element: (e: Element) => void e.setAttribute("content", value) });
  // Any "/r/whatever-<id>" opens this page, so search engines are told which address is the real one.
  const real = `${origin}${pathOf(place)}`;
  const rewriter = new HTMLRewriter()
    .on("title", { element: (e) => void e.setInnerContent(`${title} · Chews Wisely`) })
    // Search results get the longer line, which names the dish. Share cards keep the short one: their title already has it.
    .on('meta[name="description"]', set(analysis ? describe(analysis) : card))
    .on('meta[property="og:title"]', set(title))
    .on('meta[property="og:description"]', set(card))
    .on('meta[property="og:image"]', set(image))
    .on('meta[property="og:url"]', set(real))
    .on("head", add(analysis ? `<link rel="canonical" href="${esc(real)}">` : '<meta name="robots" content="noindex">'))
    .on("body", { element: (e) => void (sent && e.append(`<script type="application/json" id="boot">${sent}</script>`, { html: true })) });
  if (analysis) rewriter.on("main#app", { element: (e) => void e.setInnerContent(answerHtml(analysis), { html: true }) });
  return rewriter.transform(page);
});

// ---------- For search engines: where the read places are, and what to leave alone

app.get("/sitemap.xml", async (c) => {
  const origin = new URL(c.req.url).origin;
  // Only places with a dish to name. "No clear dish here" isn't worth sending anyone to.
  const { results } = await c.env.DB.prepare(
    "SELECT p.cid, p.name, a.created_at FROM analyses a JOIN places p ON p.cid = a.cid WHERE a.top_dish IS NOT NULL ORDER BY a.created_at DESC LIMIT 5000",
  ).all<{ cid: string; name: string; created_at: string }>();
  const urls = results.map((r) => `<url><loc>${esc(`${origin}${pathOf(r)}`)}</loc><lastmod>${esc(r.created_at.slice(0, 10))}</lastmod></url>`);
  return c.body(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n<url><loc>${esc(origin)}/</loc></url>\n${urls.join("\n")}\n</urlset>\n`, 200, {
    "Content-Type": "application/xml; charset=utf-8",
    "Cache-Control": "public, max-age=3600",
  });
});

// A search made by a crawler would spend a lookup, so "?q=" is off limits, and so is everything the page asks for behind the scenes.
app.get("/robots.txt", (c) =>
  c.text(`User-agent: *\nDisallow: /api/\nDisallow: /*?q=\n\nSitemap: ${new URL(c.req.url).origin}/sitemap.xml\n`, 200, { "Cache-Control": "public, max-age=3600" }),
);

app.notFound((c) => c.json({ error: "not_found", message: "Nothing here." }, 404));

export default app;
