// Google Maps data by way of SerpApi: finding a place, and reading its reviews.
// Everything the rest of the app needs is turned into our own shapes here, so another
// source can replace this file without touching anything else.

import { clean } from "./text.ts";
import type { Details, Place, Review, Topic } from "./types.ts";

const SERPAPI = "https://serpapi.com/search.json";

/** Where reviews come from: the key and, for local testing only, a stand-in address. */
export type Source = { key: string | undefined; url?: string };

export class SourceError extends Error {
  code: "no_key" | "quota" | "upstream";
  constructor(code: "no_key" | "quota" | "upstream", message: string) {
    super(message);
    this.code = code;
  }
}

/** Called once for every request that counts against the monthly allowance. */
export type Spend = () => void;

type Json = Record<string, any>;

async function call(source: Source, params: Record<string, string>, spend?: Spend): Promise<Json> {
  if (!source.key) throw new SourceError("no_key", "Search isn't switched on yet.");
  const url = new URL(source.url || SERPAPI);
  for (const [k, v] of Object.entries({ ...params, hl: "en", api_key: source.key })) url.searchParams.set(k, v);
  let res: Response;
  try {
    res = await fetch(url, { headers: { Accept: "application/json" } });
  } catch {
    throw new SourceError("upstream", "Couldn't reach the review source.");
  }
  const body = (await res.json().catch(() => null)) as Json | null;
  const error = typeof body?.error === "string" ? body.error : null;
  if (error) {
    // SerpApi reports an empty result as an error. That one is not a failure.
    if (/hasn't returned any results/i.test(error)) return {};
    if (res.status === 429 || /run out of searches|plan limit|throughput/i.test(error)) {
      throw new SourceError("quota", "This month's free lookups are used up.");
    }
    throw new SourceError("upstream", error);
  }
  if (!res.ok || !body) throw new SourceError("upstream", `The review source answered ${res.status}.`);
  spend?.();
  return body;
}

// ---------- Places

/** "0x89c2590a:0xbc7a6231" becomes "bc7a6231". */
export function cidOf(dataId: string): string | null {
  const m = /^0x[0-9a-f]+:0x([0-9a-f]+)$/i.exec(dataId.trim());
  return m ? m[1].toLowerCase() : null;
}

/** Google's "About" tab: a list of one-group objects, plus the service options, as group -> labels. */
export function aboutOf(r: Json): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  const add = (group: string, labels: unknown) => {
    if (!Array.isArray(labels)) return;
    const clean = labels.filter((l): l is string => typeof l === "string" && l.length > 0 && l.length <= 60).slice(0, 12);
    if (clean.length && Object.keys(out).length < 16) out[group.slice(0, 40)] = [...(out[group] ?? []), ...clean];
  };
  for (const list of [r.extensions, r.unsupported_extensions]) {
    for (const group of Array.isArray(list) ? list : []) {
      if (group && typeof group === "object") for (const [k, v] of Object.entries(group)) add(k, v);
    }
  }
  if (r.service_options && typeof r.service_options === "object") {
    add("service_options", Object.entries(r.service_options).filter(([, v]) => v === true).map(([k]) => k.replace(/_/g, " ")));
  }
  return out;
}

/** Opening hours by day, when the result carries them. Short strings only. */
export function hoursOf(r: Json): Record<string, string> | undefined {
  // A search result has { monday: "11 AM–10 PM", ... }. A place's own page has a list of one-day objects.
  const week = Array.isArray(r.hours) ? r.hours : Array.isArray(r.hours?.week) ? r.hours.week : null;
  const raw = r.operating_hours && typeof r.operating_hours === "object" ? r.operating_hours : week ? Object.assign({}, ...week.filter((d: unknown) => d && typeof d === "object")) : null;
  if (!raw) return undefined;
  const out: Record<string, string> = {};
  for (const [day, text] of Object.entries(raw)) {
    if (typeof text === "string" && text.length <= 60 && /^[a-z]{6,9}$/i.test(day)) out[day.toLowerCase()] = text;
  }
  return Object.keys(out).length ? out : undefined;
}

/** "7 PM" is 19. */
function hourOf(text: unknown): number | null {
  const m = typeof text === "string" ? /^(\d{1,2})\s*(am|pm)$/i.exec(text.replace(/\u202f|\u00a0/g, " ").trim()) : null;
  return m ? (Number(m[1]) % 12) + (m[2].toLowerCase() === "pm" ? 12 : 0) : null;
}

/** Google's "popular times" graph: for each day, how busy each hour usually is, 0 to 100. */
export function busyOf(r: Json): Record<string, [number, number][]> | undefined {
  const graph = r.popular_times?.graph_results;
  if (!graph || typeof graph !== "object") return undefined;
  const out: Record<string, [number, number][]> = {};
  for (const [day, hours] of Object.entries(graph)) {
    if (!Array.isArray(hours) || !/^[a-z]{6,9}$/i.test(day)) continue;
    const row: [number, number][] = [];
    for (const h of hours as Json[]) {
      const hour = hourOf(h?.time);
      if (hour !== null && typeof h.busyness_score === "number") row.push([hour, Math.max(0, Math.min(100, Math.round(h.busyness_score)))]);
    }
    if (row.length) out[day.toLowerCase()] = row.slice(0, 24);
  }
  return Object.keys(out).length ? out : undefined;
}

export function parseDetails(json: Json, at: string): Details | null {
  const r = json.place_results;
  if (!r || typeof r !== "object") return null;
  return { at, about: aboutOf(r), hours: hoursOf(r), price: typeof r.price === "string" ? r.price : null, busy: busyOf(r) };
}

/** Google's page for one place. One request. */
export async function placeDetails(source: Source, cid: string, at: string, spend?: Spend): Promise<Details | null> {
  // SerpApi wants the id as a plain number: our short id is its hex form.
  return parseDetails(await call(source, { engine: "google_maps", data_cid: BigInt(`0x${cid}`).toString() }, spend), at);
}

function place(r: Json): Place | null {
  const dataId = typeof r.data_id === "string" ? r.data_id : "";
  const cid = cidOf(dataId);
  if (!cid || typeof r.title !== "string") return null;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  return {
    cid,
    dataId,
    name: r.title,
    address: typeof r.address === "string" ? r.address : null,
    type: typeof r.type === "string" ? r.type : Array.isArray(r.type) && typeof r.type[0] === "string" ? r.type[0] : null,
    rating: num(r.rating),
    reviews: num(r.reviews),
    price: typeof r.price === "string" ? r.price : null,
    thumbnail: typeof r.thumbnail === "string" ? r.thumbnail : null,
    lat: num(r.gps_coordinates?.latitude),
    lng: num(r.gps_coordinates?.longitude),
    open: typeof r.open_state === "string" ? r.open_state : null,
    hours: hoursOf(r),
    about: aboutOf(r),
  };
}

/** A search answers with a list, or with a single place when the name matches exactly one. */
export function parsePlaces(json: Json): Place[] {
  const raw: Json[] = Array.isArray(json.local_results) ? json.local_results : json.place_results ? [json.place_results] : [];
  const seen = new Set<string>();
  const out: Place[] = [];
  for (const r of raw) {
    const p = place(r);
    if (p && !seen.has(p.cid)) {
      seen.add(p.cid);
      out.push(p);
    }
  }
  return out;
}

export async function searchPlaces(
  source: Source,
  q: string,
  near: { lat: number; lng: number } | null,
  spend?: Spend,
): Promise<Place[]> {
  const params: Record<string, string> = { engine: "google_maps", type: "search", q };
  if (near) params.ll = `@${near.lat.toFixed(4)},${near.lng.toFixed(4)},13z`;
  return parsePlaces(await call(source, params, spend)).slice(0, 8);
}

/** The restaurants Google lists first around a point. `zoom` sets how wide an area it looks at. */
export async function placesAround(source: Source, at: { lat: number; lng: number }, zoom: number, spend?: Spend): Promise<Place[]> {
  const params = { engine: "google_maps", type: "search", q: "restaurants", ll: `@${at.lat.toFixed(5)},${at.lng.toFixed(5)},${zoom}z` };
  return parsePlaces(await call(source, params, spend));
}

// ---------- Reviews

/** What the reviewer answered when Google asked about the visit. Kept as given: short text and numbers only. */
export function detailsOf(raw: unknown): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [k, v] of Object.entries(raw)) {
    if (Object.keys(out).length >= 24) break;
    if (typeof v === "number" && Number.isFinite(v)) out[k.slice(0, 40)] = v;
    else if (typeof v === "string" && v.trim() && v.length <= 300) out[k.slice(0, 40)] = clean(v);
  }
  return out;
}

export type ReviewPage = { reviews: Review[]; topics: Topic[]; next: string | null };

export function parseReviewPage(json: Json): ReviewPage {
  const reviews: Review[] = [];
  for (const r of Array.isArray(json.reviews) ? (json.reviews as Json[]) : []) {
    const text = clean(typeof r.snippet === "string" ? r.snippet : (r.extracted_snippet?.original ?? ""));
    if (!text) continue; // a star rating with no words tells us nothing about dishes
    reviews.push({
      id: String(r.review_id ?? r.link ?? `${r.user?.name}:${r.iso_date}`),
      rating: typeof r.rating === "number" ? r.rating : null,
      text,
      date: typeof r.iso_date === "string" ? r.iso_date : null,
      author: typeof r.user?.name === "string" ? r.user.name : "A reviewer",
      link: typeof r.link === "string" ? r.link : null,
      images: Array.isArray(r.images) ? r.images.filter((u: unknown): u is string => typeof u === "string") : [],
      likes: typeof r.likes === "number" ? r.likes : 0,
      details: detailsOf(r.details),
    });
  }
  const topics: Topic[] = [];
  for (const t of Array.isArray(json.topics) ? (json.topics as Json[]) : []) {
    if (typeof t.keyword === "string" && typeof t.mentions === "number") topics.push({ keyword: t.keyword, mentions: t.mentions });
  }
  const next = json.serpapi_pagination?.next_page_token;
  return { reviews, topics, next: typeof next === "string" && next ? next : null };
}

const PAGE = 60; // the most SerpApi returns in one request

async function chain(
  source: Source,
  dataId: string,
  sort: "qualityScore" | "newestFirst",
  want: number,
  maxCalls: number,
  spend?: Spend,
  onPage?: (page: ReviewPage) => void,
): Promise<ReviewPage> {
  const all: ReviewPage = { reviews: [], topics: [], next: null };
  let token: string | null = null;
  for (let i = 0; i < maxCalls && all.reviews.length < want; i++) {
    const params: Record<string, string> = { engine: "google_maps_reviews", data_id: dataId, sort_by: sort, num: String(PAGE) };
    if (token) params.next_page_token = token;
    let json: Json;
    try {
      json = await call(source, params, spend);
    } catch (e) {
      // Google's first page has a fixed size, and SerpApi has at times refused "num" there.
      if (!token && e instanceof SourceError && e.code === "upstream" && /num/i.test(e.message)) {
        delete params.num;
        json = await call(source, params, spend);
      } else if (all.reviews.length) {
        break; // keep what we have
      } else {
        throw e;
      }
    }
    const page = parseReviewPage(json);
    all.reviews.push(...page.reviews);
    if (page.topics.length) all.topics = page.topics;
    onPage?.(page);
    token = page.next;
    if (!token) break;
  }
  return all;
}

/**
 * About `want` reviews: Google's "most relevant" ones (long, detailed, well liked) and the newest,
 * so the answer reflects both what the place is known for and how it is doing lately.
 */
export async function fetchReviews(
  source: Source,
  dataId: string,
  want: number,
  spend?: Spend,
  onProgress?: (count: number) => void,
): Promise<{ reviews: Review[]; topics: Topic[] }> {
  let count = 0;
  const tick = (p: ReviewPage) => onProgress?.((count += p.reviews.length));
  const [best, newest] = await Promise.all([
    chain(source, dataId, "qualityScore", Math.ceil(want * 0.6), 2, spend, tick),
    chain(source, dataId, "newestFirst", Math.ceil(want * 0.4), 1, spend, tick).catch(() => ({ reviews: [], topics: [], next: null }) as ReviewPage),
  ]);
  const seen = new Set<string>();
  const reviews: Review[] = [];
  for (const r of [...best.reviews.slice(0, Math.ceil(want * 0.6)), ...newest.reviews, ...best.reviews]) {
    if (seen.has(r.id) || reviews.length >= want) continue;
    seen.add(r.id);
    reviews.push(r);
  }
  return { reviews, topics: best.topics.length ? best.topics : newest.topics };
}
