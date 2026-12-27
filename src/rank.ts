// Turning tagged reviews into a ranked list of dishes. No model calls in here:
// the model only says who talked about what, and this file does all the counting.

import { dishKey, findQuote, sentenceCase, sized, words } from "./text.ts";
import type { Course, Dish, Feel, ForTwo, Group, Photo, Quote, Review, Tagged, Topic, Verdict } from "./types.ts";

const YEAR = 365 * 86_400_000;

/** Newer reviews count a little more: kitchens change. */
function recency(date: string | null, now: number): number {
  if (!date) return 0.8;
  const age = now - Date.parse(date);
  if (!(age >= 0)) return 1;
  return age < YEAR ? 1 : age < 3 * YEAR ? 0.75 : 0.5;
}

const WEIGHT: Record<Feel, number> = { love: 1, like: 0.6, mixed: -0.3, bad: -1.2 };
const RANK_OF: Record<Feel, number> = { love: 0, like: 1, mixed: 2, bad: 3 };

/** Names with the same key are one dish before the model is even asked. */
export function namesByKey(tagged: Tagged[]): Map<string, Map<string, number>> {
  const out = new Map<string, Map<string, number>>();
  for (const t of tagged) {
    const key = dishKey(t.name);
    if (!key) continue;
    const names = out.get(key) ?? new Map<string, number>();
    // "the birria tacos" and "birria tacos" are one spelling, and what it came with isn't part of the name.
    const shown = t.name.trim().toLowerCase().replace(/^(the|a|an|their|our|my|some)\s+/, "").replace(/\s+(with|w\/)\s.*$/, "");
    names.set(shown, (names.get(shown) ?? 0) + 1);
    out.set(key, names);
  }
  return out;
}

/** The spelling most reviewers used. */
function commonName(names: Map<string, number>): string {
  return [...names].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0][0];
}

function matchTopic(keys: string[], names: string[], topics: Topic[]): Topic | null {
  const mine = new Set(keys);
  const tokens = new Set(names.flatMap((n) => dishKey(n).split(" ")));
  let best: Topic | null = null;
  for (const t of topics) {
    const k = dishKey(t.keyword);
    if (!k) continue;
    const exact = mine.has(k);
    // "birria" also speaks for "birria tacos", but only when it is the whole point of the name.
    const inside = !exact && k.split(" ").every((w) => tokens.has(w)) && k.length >= 4;
    if (!exact && !inside) continue;
    if (!best || exact || t.mentions > best.mentions) best = t;
    if (exact) break;
  }
  return best;
}

type Say = { review: number; feel: Feel; quote: string; course: Course; name: string };

export function buildDishes(
  reviews: Review[],
  tagged: Tagged[],
  groups: Group[],
  topics: Topic[],
  now: number,
): { dishes: Dish[]; skip: Dish[] } {
  const byKey = namesByKey(tagged);

  // Which group each key belongs to. Keys the model didn't group stand alone.
  const groupOf = new Map<string, Group>();
  for (const g of groups) for (const k of g.keys) if (byKey.has(k) && !groupOf.has(k)) groupOf.set(k, g);
  for (const [key, names] of byKey) {
    if (!groupOf.has(key)) groupOf.set(key, { name: sentenceCase(commonName(names)), keys: [key], generic: false, course: null });
  }

  // What each review said about each dish. One opinion per review per dish, so nobody counts twice.
  const said = new Map<Group, Map<number, Say>>();
  const perReview = new Map<number, Set<Group>>();
  for (const t of tagged) {
    const g = groupOf.get(dishKey(t.name));
    if (!g || !reviews[t.review]) continue;
    const m = said.get(g) ?? new Map<number, Say>();
    const had = m.get(t.review);
    if (!had || RANK_OF[t.feel] > RANK_OF[had.feel]) m.set(t.review, { ...t });
    said.set(g, m);
    (perReview.get(t.review) ?? perReview.set(t.review, new Set()).get(t.review)!).add(g);
  }

  const all: (Dish & { generic: boolean })[] = [];
  for (const [g, m] of said) {
    let fans = 0, raves = 0, mixed = 0, complaints = 0, score = 0;
    const courses = new Map<Course, number>();
    const quotes: (Quote & { order: number })[] = [];
    const photos: (Photo & { order: number })[] = [];
    for (const s of m.values()) {
      const r = reviews[s.review];
      if (s.feel === "love") raves++;
      if (s.feel === "love" || s.feel === "like") fans++;
      else if (s.feel === "mixed") mixed++;
      else complaints++;
      score += WEIGHT[s.feel] * recency(r.date, now);
      courses.set(s.course, (courses.get(s.course) ?? 0) + 1);

      const text = findQuote(r.text, s.quote, s.name);
      if (text) {
        // Best quotes first: raves, a readable length, recent.
        const length = text.length < 40 ? 2 : text.length > 180 ? 1 : 0;
        quotes.push({
          text, author: r.author, rating: r.rating, date: r.date, link: r.link, feel: s.feel,
          order: RANK_OF[s.feel] * 10 + length * 2 + (1 - recency(r.date, now)) * 4,
        });
      }
      if (s.feel === "love" || s.feel === "like") {
        // A photo from a review about one dish is probably that dish. From a review about five, who knows.
        const others = perReview.get(s.review)?.size ?? 1;
        r.images.forEach((url, i) => photos.push({ url: sized(url, 900), link: r.link, order: others * 10 + i + (1 - recency(r.date, now)) * 4 }));
      }
    }
    const names = g.keys.flatMap((k) => [...(byKey.get(k)?.keys() ?? [])]);
    const google = matchTopic(g.keys, names, topics);
    if (google) score += Math.min(2, Math.log10(1 + google.mentions)) * 0.5;

    const course = g.course ?? ([...courses].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "other");
    const seenPhoto = new Set<string>();
    all.push({
      name: g.name,
      course,
      fans, raves, mixed, complaints,
      mentions: m.size,
      google,
      score: Math.round(score * 100) / 100,
      why: null,
      quotes: quotes.sort((a, b) => a.order - b.order).map(({ order: _, ...q }) => q),
      photos: photos
        .sort((a, b) => a.order - b.order)
        .filter((p) => !seenPhoto.has(p.url) && seenPhoto.add(p.url))
        .slice(0, 8)
        .map(({ order: _, ...p }) => p),
      generic: g.generic,
    });
  }

  // "tonkotsu" may sit inside several names. Google's count belongs to one dish: the most talked about.
  const holder = new Map<string, (typeof all)[number]>();
  for (const d of all) {
    if (!d.google || d.generic) continue;
    const had = holder.get(d.google.keyword);
    const exact = (x: (typeof all)[number]) => dishKey(x.name) === dishKey(x.google!.keyword);
    if (!had || (exact(d) && !exact(had)) || (exact(d) === exact(had) && d.mentions > had.mentions)) holder.set(d.google.keyword, d);
  }
  for (const d of all) {
    if (d.google && holder.get(d.google.keyword) !== d) {
      d.score = Math.round((d.score - Math.min(2, Math.log10(1 + d.google.mentions)) * 0.5) * 100) / 100;
      d.google = null;
    }
  }

  const strip = ({ generic: _, ...d }: Dish & { generic: boolean }): Dish => d;
  const isSkip = (d: Dish) => d.complaints >= 2 && d.complaints >= d.fans;

  let good = all.filter((d) => !d.generic && d.fans > 0 && d.score > 0 && !isSkip(d));
  // A place where people only ever say "the pizza" still deserves an answer.
  if (!good.length) good = all.filter((d) => d.fans > 0 && d.score > 0 && !isSkip(d));
  good.sort((a, b) => b.score - a.score || b.fans - a.fans);
  // One person's passing mention is noise once there are dishes several people back.
  const backed = good.filter((d) => d.fans >= 2);
  if (backed.length >= 3) good = backed;

  const skip = all
    .filter((d) => !d.generic && isSkip(d))
    .sort((a, b) => b.complaints - a.complaints)
    .slice(0, 4)
    // Complaints first here: this list is about what went wrong.
    .map((d) => ({ ...strip(d), quotes: d.quotes.filter((q) => q.feel === "bad" || q.feel === "mixed").sort((a, b) => RANK_OF[b.feel] - RANK_OF[a.feel]) }));

  // The top pick shouldn't hand its photos to the dishes below it.
  const used = new Set<string>();
  const dishes = good.slice(0, 10).map((d) => {
    const photos = d.photos.filter((p) => !used.has(p.url));
    photos.forEach((p) => used.add(p.url));
    return { ...strip(d), quotes: d.quotes.filter((q) => q.feel !== "bad").slice(0, 5), photos };
  });
  return { dishes, skip };
}

export function verdict(dishes: Dish[]): Verdict {
  const [first, second] = dishes;
  if (!first || first.fans < 3) return "thin";
  if (!second) return "clear";
  return first.score >= second.score * 1.4 && first.fans > second.fans ? "clear" : "close";
}

/** A sensible order for two: something to start, two different mains, maybe a dessert. */
export function forTwo(dishes: Dish[]): ForTwo | null {
  const solid = dishes.filter((d) => d.fans >= 2);
  const mains = solid.filter((d) => d.course === "main" || d.course === "other").slice(0, 2).map((d) => d.name);
  const start = solid.find((d) => d.course === "starter" || d.course === "side")?.name ?? null;
  const finish = solid.find((d) => d.course === "dessert")?.name ?? null;
  if (mains.length < 2 && !(mains.length === 1 && (start || finish))) return null;
  return { start, mains, finish };
}

/** Reviewer photos for when a dish has none of its own. */
export function placePhotos(reviews: Review[], taken: Set<string>, max = 12): Photo[] {
  const out: Photo[] = [];
  for (const r of reviews) {
    for (const url of r.images) {
      const big = sized(url, 900);
      if (taken.has(big) || out.length >= max) continue;
      taken.add(big);
      out.push({ url: big, link: r.link });
    }
  }
  return out;
}

/** Does this name look like a real menu item rather than a shrug? */
export function specific(name: string): boolean {
  const w = words(name);
  const vague = new Set(["food", "meal", "dinner", "lunch", "breakfast", "brunch", "everything", "menu", "drinks", "dish", "dishes", "portion", "portions", "service", "stuff", "items", "appetizers", "entrees", "desserts", "mains", "starters", "sides", "apps", "cocktails", "cocktail", "beer", "beers", "wine", "wines", "seafood", "sauce", "sauces"]);
  return w.length > 0 && w.length <= 8 && !(w.length === 1 && vague.has(w[0])) && name.length <= 60;
}
