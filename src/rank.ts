// Turning tagged reviews into a ranked list of dishes. No model calls in here:
// the model only says who talked about what, and this file does all the counting.

import type { Head } from "./family.ts";
import { dishKey, findQuote, latinShare, mentions, PRAISE, sentenceCase, sized, words } from "./text.ts";
import type { Course, Dish, Extra, Feel, Group, Photo, Quote, Review, Tagged, Topic, Verdict } from "./types.ts";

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
    const said = t.name.trim().toLowerCase().replace(/^(the|a|an|their|our|my|some)\s+/, "").replace(/\s+(with|w\/)\s.*$/, "");
    // "great ramen" is shown as "ramen": the praise is the reviewer's, not the menu's.
    const [first, ...rest] = said.split(" ");
    const shown = rest.length && PRAISE.has(first) ? rest.join(" ") : said;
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

// ---------- Praised, but not an answer
// "Get the sushi" at a sushi bar tells you nothing, and garlic sauce is not dinner. These still get
// counted and shown. They just can't be the pick while a real dish has a few people behind it.

// What goes on a dish. Matched on the last word: "garlic sauce", "house dressing".
const SAUCES = new Set(["sauce", "dressing", "mayo", "mayonnaise", "aioli", "ketchup", "syrup", "gravy", "vinaigrette", "seasoning", "butter", "jam", "toum", "tahini"]);
// What you drink. Also the last word: "oreo milkshake", "thai iced tea".
const DRINKS = new Set([
  "coffee", "tea", "latte", "cappuccino", "espresso", "americano", "macchiato", "mocha", "cortado", "chai", "matcha", "beer", "lager", "ale", "ipa",
  "wine", "sake", "soju", "cocktail", "margarita", "mojito", "martini", "sangria", "mimosa", "spritz", "juice", "soda", "lemonade", "smoothie",
  "milkshake", "shake", "lassi", "boba", "kombucha", "water", "cola", "coke",
]);
// Where the drinks are the point, so a drink can be the pick. "Sushi bar" and "salad bar" are not bars.
const DRINKS_PLACE = /\b(coffee|cafe|espresso|tea|bubble|boba|juice|smoothie|pub|gastropub|brewery|brewpub|taproom|winery|cocktail|beer|wine|sake|izakaya|lounge|distillery|(?<!(sushi|salad|snack|oyster|dessert|noodle|burger|raw) )bar)\b/;
// One word that names an ingredient or a whole shelf of the menu, wherever you are.
const ANYWHERE = new Set([
  "chicken", "beef", "pork", "lamb", "fish", "shrimp", "prawn", "tofu", "paneer", "egg", "cheese", "veg",
  "rice", "bread", "noodle", "salad", "soup", "sandwich", "pasta", "curry", "roll", "sushi",
]);

/** Why this can't be the pick, or null when it can. `place` is what the restaurant calls itself. */
export function extraOf(d: { name: string; course: Course }, place?: { name: string; type?: string | null } | null): Extra | null {
  const key = dishKey(d.name).split(" ").filter(Boolean);
  if (!key.length) return null;
  const last = key.at(-1)!;
  // The name of the place and what kind of place it is: "sushi" at Hoshi & Sushi, a sushi restaurant.
  const house = new Set(place ? dishKey(`${place.name} ${place.type ?? ""}`).split(" ") : []);
  if ((key.length === 1 && ANYWHERE.has(last)) || key.every((w) => house.has(w))) return "general";
  if (SAUCES.has(last)) return "sauce";
  if (d.course === "drink" || DRINKS.has(last)) return place && DRINKS_PLACE.test(words(`${place.type ?? ""} ${place.name}`).join(" ")) ? null : "drink";
  return d.course === "side" ? "side" : null;
}

export function buildDishes(
  reviews: Review[],
  tagged: Tagged[],
  groups: Group[],
  topics: Topic[],
  now: number,
  heads: Head[] = [],
  place: { name: string; type?: string | null } | null = null,
): { dishes: Dish[]; skip: Dish[] } {
  const byKey = namesByKey(tagged);

  // Which group each key belongs to. Keys nobody grouped stand alone.
  const headOf = new Map<string, Head>();
  for (const h of heads) for (const k of h.keys) headOf.set(k, h);
  const groupOf = new Map<string, Group>();
  for (const g of groups) for (const k of g.keys) if (byKey.has(k) && !groupOf.has(k) && !headOf.has(k)) groupOf.set(k, g);
  for (const [key, names] of byKey) {
    if (!groupOf.has(key) && !headOf.has(key)) groupOf.set(key, { name: sentenceCase(commonName(names)), keys: [key], course: null });
  }

  // What each review said about each dish. One opinion per review per dish, so nobody counts twice.
  // `general` holds praise for a whole family ("the shawarma"), kept beside the family's leading dish.
  const said = new Map<Group, Map<number, Say>>();
  const general = new Map<Group, Map<number, Say & { head: Head }>>();
  const perReview = new Map<number, Set<Group>>();
  const keep = <T extends Say>(into: Map<Group, Map<number, T>>, g: Group, t: T) => {
    const m = into.get(g) ?? new Map<number, T>();
    const had = m.get(t.review);
    if (!had || RANK_OF[t.feel] > RANK_OF[had.feel]) m.set(t.review, t);
    into.set(g, m);
  };
  for (const t of tagged) {
    if (!reviews[t.review]) continue;
    const key = dishKey(t.name);
    const head = headOf.get(key);
    if (head) {
      const g = groupOf.get(head.into);
      if (g) keep(general, g, { ...t, head });
      continue;
    }
    const g = groupOf.get(key);
    if (!g) continue;
    keep(said, g, { ...t });
    (perReview.get(t.review) ?? perReview.set(t.review, new Set()).get(t.review)!).add(g);
  }
  // A family with praise but no dish of its own in the reviews still needs somewhere to show.
  for (const g of general.keys()) if (!said.has(g)) said.set(g, new Map());

  const all: Dish[] = [];
  for (const [g, m] of said) {
    let fans = 0, raves = 0, mixed = 0, complaints = 0, score = 0;
    const courses = new Map<Course, number>();
    const quotes: (Quote & { order: number })[] = [];
    const photos: (Photo & { order: number })[] = [];
    const use = (s: Say, r: Review, later: number) => {
      const text = findQuote(r.text, s.quote, s.name);
      if (text) {
        // Best quotes first: raves, a readable length, recent.
        const length = text.length < 40 ? 2 : text.length > 180 ? 1 : 0;
        // A quote that never says the dish's name is thin evidence for it. It waits behind the ones that do.
        const unnamed = mentions(text, s.name) ? 0 : 15;
        quotes.push({
          text, author: r.author, rating: r.rating, date: r.date, link: r.link, feel: s.feel,
          // A quote the reader can't read goes after the ones they can.
          order: later + RANK_OF[s.feel] * 10 + length * 2 + (1 - recency(r.date, now)) * 4 + unnamed + (latinShare(text) < 0.7 ? 60 : 0),
        });
      }
      if (s.feel === "love" || s.feel === "like") {
        // A photo from a review about one dish is probably that dish. From a review about five, who knows.
        const others = perReview.get(s.review)?.size ?? 1;
        r.images.forEach((url, i) => photos.push({ url: sized(url, 900), link: r.link, order: later + others * 10 + i + (1 - recency(r.date, now)) * 4 }));
      }
    };
    for (const s of m.values()) {
      const r = reviews[s.review];
      if (s.feel === "love") raves++;
      if (s.feel === "love" || s.feel === "like") fans++;
      else if (s.feel === "mixed") mixed++;
      else complaints++;
      score += WEIGHT[s.feel] * recency(r.date, now);
      // What a reviewer ticked as "recommended" comes without a course: let the written mentions decide.
      if (s.course !== "other" || !courses.size) courses.set(s.course, (courses.get(s.course) ?? 0) + 1);
      use(s, r, 0);
    }

    // The family's praise: worth half as much as praise by name, and never counted for the same review twice.
    const family = new Map<Head, number>();
    for (const s of general.get(g)?.values() ?? []) {
      if (m.has(s.review)) continue;
      const r = reviews[s.review];
      score += 0.5 * WEIGHT[s.feel] * recency(r.date, now);
      if (s.feel === "love" || s.feel === "like") family.set(s.head, (family.get(s.head) ?? 0) + 1);
      use(s, r, 100);
    }
    const familyFans = [...family.values()].reduce((a, b) => a + b, 0);
    const familyName = [...family].sort((a, b) => b[1] - a[1])[0]?.[0].name;

    const names = g.keys.flatMap((k) => [...(byKey.get(k)?.keys() ?? [])]);
    const google = matchTopic(g.keys, names, topics);
    if (google) score += Math.min(2, Math.log10(1 + google.mentions)) * 0.5;

    const byCount = [...courses].sort((a, b) => b[1] - a[1]);
    const course = g.course ?? ((byCount.find(([c]) => c !== "other") ?? byCount[0])?.[0] ?? "other");
    const seenPhoto = new Set<string>();
    all.push({
      name: g.name,
      course,
      fans, raves, mixed, complaints,
      mentions: m.size,
      general: familyFans ? { name: familyName!, fans: familyFans } : null,
      google,
      score: Math.round(score * 100) / 100,
      why: null,
      quotes: quotes.sort((a, b) => a.order - b.order).map(({ order: _, ...q }) => q),
      photos: photos
        .sort((a, b) => a.order - b.order)
        .filter((p) => !seenPhoto.has(p.url) && seenPhoto.add(p.url))
        .slice(0, 8)
        .map(({ order: _, ...p }) => p),
    });
  }

  // "tonkotsu" may sit inside several names. Google's count belongs to one dish: the most talked about.
  const holder = new Map<string, Dish>();
  for (const d of all) {
    if (!d.google) continue;
    const had = holder.get(d.google.keyword);
    const exact = (x: Dish) => dishKey(x.name) === dishKey(x.google!.keyword);
    if (!had || (exact(d) && !exact(had)) || (exact(d) === exact(had) && d.mentions > had.mentions)) holder.set(d.google.keyword, d);
  }
  for (const d of all) {
    if (d.google && holder.get(d.google.keyword) !== d) {
      d.score = Math.round((d.score - Math.min(2, Math.log10(1 + d.google.mentions)) * 0.5) * 100) / 100;
      d.google = null;
    }
  }

  const backers = (d: Dish) => d.fans + (d.general?.fans ?? 0);
  const isSkip = (d: Dish) => d.complaints >= 2 && d.complaints >= d.fans;

  let good = all.filter((d) => backers(d) > 0 && d.score > 0 && !isSkip(d));
  good.sort((a, b) => b.score - a.score || backers(b) - backers(a));
  // One person's passing mention is noise once there are dishes several people back.
  const backed = good.filter((d) => backers(d) >= 2);
  if (backed.length >= 3) good = backed;

  const skip = all
    .filter(isSkip)
    .sort((a, b) => b.complaints - a.complaints)
    .slice(0, 4)
    // Complaints first here: this list is about what went wrong.
    .map((d) => ({ ...d, quotes: d.quotes.filter((q) => q.feel === "bad" || q.feel === "mixed").sort((a, b) => RANK_OF[b.feel] - RANK_OF[a.feel]) }));

  // The same ten as ever, but real dishes go ahead of the sides, sauces, drinks and "the sushi".
  // Only when a real dish has three people behind it: one mention shouldn't unseat what forty praised.
  const top = good.slice(0, 10);
  for (const d of top) {
    const extra = extraOf(d, place);
    if (extra) d.extra = extra;
  }
  const real = top.filter((d) => !d.extra);
  const ordered = real[0] && backers(real[0]) >= 3 ? [...real, ...top.filter((d) => d.extra)] : top;

  // The top pick shouldn't hand its photos to the dishes below it.
  const used = new Set<string>();
  const dishes = ordered.map((d) => {
    const photos = d.photos.filter((p) => !used.has(p.url));
    photos.forEach((p) => used.add(p.url));
    return { ...d, quotes: d.quotes.filter((q) => q.feel !== "bad").slice(0, 5), photos };
  });
  return { dishes, skip };
}

export function verdict(dishes: Dish[]): Verdict {
  // A pick is weighed against the other dishes, not against the fries.
  const [first, second] = dishes[0]?.extra ? dishes : dishes.filter((d) => !d.extra);
  if (!first || first.fans + (first.general?.fans ?? 0) < 3) return "thin";
  if (!second) return "clear";
  return first.score >= second.score * 1.4 && first.fans > second.fans ? "clear" : "close";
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

// Words that never name a dish, alone or together: "customer service", "vegetarian options".
const VAGUE = new Set([
  "food", "meal", "dinner", "lunch", "breakfast", "brunch", "everything", "menu", "drink", "drinks", "dish", "dishes", "portion", "portions",
  "service", "stuff", "items", "item", "option", "options", "customer", "staff", "price", "prices", "value", "atmosphere", "place",
  "experience", "order", "takeout", "delivery", "vegetarian", "vegan", "halal", "gluten", "free", "choice", "choices", "selection",
]);
// Words that say too little alone ("the platter") but are fine inside a name ("seafood platter").
const VAGUE_ALONE = new Set([
  "appetizers", "appetizer", "entrees", "entree", "desserts", "mains", "starters", "sides", "apps", "cocktails", "cocktail", "beer", "beers",
  "wine", "wines", "seafood", "sauce", "sauces", "meat", "meats", "plate", "plates", "platter", "platters", "combo", "combos", "special", "specials",
  // Parts of a dish, not dishes.
  "broth", "gravy", "topping", "toppings", "crust", "dough", "filling", "batter", "seasoning",
]);

/** Does this name look like a real menu item rather than a shrug? */
export function specific(name: string): boolean {
  const w = words(name);
  if (!w.length || w.length > 6 || name.length > 60) return false;
  if (w.length === 1) return !VAGUE.has(w[0]) && !VAGUE_ALONE.has(w[0]);
  return !w.every((x) => VAGUE.has(x));
}
