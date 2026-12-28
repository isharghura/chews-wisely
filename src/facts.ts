// What reviewers answered when Google asked about their visit: scores for food, service and
// atmosphere, what they spent, how loud it was, how long they waited. Counted here, no model involved.

import { fromName, type Fits } from "./diet.ts";
import type { Analysis, Review } from "./types.ts";

export type Score = { avg: number; n: number };
/**
 * The middle answer on a scale ("Quiet, easy to talk"), how many gave it, and out of how many.
 * `step` of `steps` is where it sits on that scale, counting from 0, so the page can draw it.
 */
export type Middle = { answer: string; n: number; of: number; step?: number; steps?: number };
/** `dist` is the price brackets reviewers picked, cheapest first, with how many picked each. `at` is the one the middle answer falls in. */
export type Spend = { currency: string; typical: number; label: string; n: number; dist?: { label: string; n: number }[]; at?: number };

export type Facts = {
  food: Score | null;
  service: Score | null;
  atmosphere: Score | null;
  /** What people say they spent each. `label` is the middle answer as Google words it ("CA$20–30"). */
  spend: Spend | null;
  noise: Middle | null;
  wait: Middle | null;
  parking: Middle | null;
  /** "Dinner" when most reviewers came for dinner, and so on. */
  meal: Middle | null;
  /** How many reviewers ticked an outdoor patio or terrace. */
  patio: number;
  /** The most common answer about booking ("Reservations recommended"). */
  booking?: Middle | null;
  /** How many reviews say dogs are welcome, and how many say they aren't. Most places get neither. */
  dogs?: { yes: number; no: number };
  /** How many reviews call it good value or the portions big, and how many call it pricey or the portions small. */
  worth?: { yes: number; no: number };
};

const ENOUGH_SCORES = 5;
const ENOUGH_ANSWERS = 3;

const median = (sorted: number[]) => sorted[Math.floor((sorted.length - 1) / 2)];

/** "CA$20–30" is 25 Canadian dollars. "CA$100+" counts as 100: all we know is that it was at least that. */
export function spendOf(text: string): { currency: string; amount: number } | null {
  const m = /^(\D*?)\s*([\d,.]+)\s*(?:[–—-]\s*([\d,.]+))?\s*(\D*)$/.exec(text.replace(/\u202f|\u00a0/g, " ").trim());
  if (!m) return null;
  const n = (s: string) => Number(s.replace(/,/g, ""));
  const low = n(m[2]);
  const high = m[3] ? n(m[3]) : low;
  const currency = (m[1] || m[4].replace("+", "")).trim();
  if (!Number.isFinite(low) || !Number.isFinite(high) || !currency) return null;
  return { currency, amount: (low + high) / 2 };
}

/** The two ends of a bracket: "CA$20–30" is 20 to 30, and "CA$100+" has no top. */
function bounds(label: string): [number, number] | null {
  const nums = label.replace(/,/g, "").match(/\d+(?:\.\d+)?/g)?.map(Number);
  if (!nums?.length) return null;
  return [nums[0], nums.length > 1 ? nums[1] : label.includes("+") ? Infinity : nums[0]];
}

function score(reviews: Review[], key: string): Score | null {
  const all = reviews.map((r) => r.details?.[key]).filter((v): v is number => typeof v === "number" && v >= 1 && v <= 5);
  if (all.length < ENOUGH_SCORES) return null;
  return { avg: Math.round((all.reduce((a, b) => a + b, 0) / all.length) * 10) / 10, n: all.length };
}

/** The middle answer when the answers have an order (quiet to loud, no wait to a long one). */
function middle(reviews: Review[], key: string, rank: (answer: string) => number | null, steps: number, stepOf: (at: number) => number = (at) => at): Middle | null {
  const all = reviews
    .map((r) => r.details?.[key])
    .filter((v): v is string => typeof v === "string")
    .map((answer) => ({ answer, at: rank(answer) }))
    .filter((a): a is { answer: string; at: number } => a.at !== null)
    .sort((a, b) => a.at - b.at);
  if (all.length < ENOUGH_ANSWERS) return null;
  const mid = all[Math.floor((all.length - 1) / 2)];
  return { answer: mid.answer, n: all.filter((a) => a.at === mid.at).length, of: all.length, step: Math.min(steps - 1, stepOf(mid.at)), steps };
}

const NOISE = ["very quiet", "quiet", "moderate", "loud", "very loud"];
const noiseRank = (a: string) => {
  const s = a.toLowerCase();
  const i = s.startsWith("very quiet") ? 0 : s.startsWith("quiet") ? 1 : s.startsWith("moderate") ? 2 : s.startsWith("very loud") ? 4 : s.startsWith("loud") ? 3 : -1;
  return i < 0 ? null : i;
};
export const NOISE_STEPS = NOISE.length;

/** Minutes, roughly: "No wait" 0, "Up to 10 min" 10, "10-30 min" 30, anything in hours 90. */
const waitRank = (a: string) => {
  const s = a.toLowerCase();
  if (s.startsWith("no wait")) return 0;
  if (/\bhr|hour/.test(s)) return 90;
  const nums = s.match(/\d+/g);
  return nums ? Number(nums.at(-1)) : null;
};

/** Five steps for the page: no wait, up to 10 minutes, up to 30, up to an hour, longer. */
const waitStep = (minutes: number) => (minutes <= 0 ? 0 : minutes <= 10 ? 1 : minutes <= 30 ? 2 : minutes <= 60 ? 3 : 4);

const parkingRank = (a: string) => {
  const s = a.toLowerCase();
  return s.startsWith("plenty") ? 0 : s.startsWith("somewhat") ? 1 : s.startsWith("difficult") ? 2 : null;
};

const DOGS_YES = /\b(dog|pet)[- ]friendly\b|\b(dogs?|pets?) (are |were |is |was )?(allowed|welcomed?)\b|\b(brought|bring|took|take|with) (my|our|your|his|her|their) (dogs?|pup|puppy|pooch)\b|\bwater bowl/i;
const DOGS_NO = /\bno (dogs|pets)\b|\b(dogs?|pets?) (are |were |is |was )?not (allowed|welcome)\b|\bnot (dog|pet)[- ]friendly\b/i;

// "Not worth it" has to land on the other side, so the good-value wording refuses a "not" in front.
const WORTH_YES = new RegExp(
  [
    "\\b(huge|generous|big|large|massive|hearty|good|great|decent) (portions?|servings?|helpings?)\\b",
    "\\bportions? (are|were|is|was) (huge|generous|big|large|massive|great|good|hearty)\\b",
    "(?<!not (a |an |that |very |really )?)\\b(great|good|excellent|amazing|unbeatable|fantastic) (value|deal)\\b",
    "(?<!(not|n't|isn't|wasn't|hardly|barely) (really |quite |even )?)\\bworth (it|every|the (price|money))\\b",
    "\\b(reasonably priced|reasonable prices?|affordable|inexpensive|well[- ]priced|fairly priced|fair prices?)\\b",
    "\\bbang for (your|the) buck\\b",
    "(?<!not (a |very |really |good |great )?)\\bvalue for (the )?money\\b",
  ].join("|"),
  "i",
);
const WORTH_NO = /\bover[- ]?priced\b|\bpric(e)?y\b|\b(too|very|so|really|quite|bit|little) expensive\b|\bexpensive for\b|\b(not|n't|isn't|wasn't|hardly) (really |quite |even )?worth\b|\b(small|tiny|skimpy|stingy) (portions?|servings?)\b|\bportions? (are|were|is|was) (small|tiny|getting smaller)\b|\brip[- ]?off\b|\bwaste of money\b/i;

export function factsOf(reviews: Review[]): Facts {
  // Spend: the middle answer, among those in the currency most reviewers used.
  const spends = reviews.flatMap((r) => {
    const label = r.details?.price_per_person;
    const parsed = typeof label === "string" ? spendOf(label) : null;
    return parsed ? [{ ...parsed, label: label as string }] : [];
  });
  const byCurrency = new Map<string, number>();
  for (const s of spends) byCurrency.set(s.currency, (byCurrency.get(s.currency) ?? 0) + 1);
  const currency = [...byCurrency].sort((a, b) => b[1] - a[1])[0]?.[0];
  const mine = spends.filter((s) => s.currency === currency).sort((a, b) => a.amount - b.amount);
  const mid = mine[Math.floor((mine.length - 1) / 2)];
  // The brackets people picked, cheapest first, so the page can show the spread and not only the middle.
  // Google has changed its brackets over the years, so "$30–40" and "$30–50" turn up for the same
  // place. A bracket that sits inside a wider one people also picked is counted with the wider one.
  const brackets = new Map<string, { label: string; low: number; high: number; n: number }>();
  for (const s of mine) {
    const range = bounds(s.label);
    if (range) brackets.set(s.label, { label: s.label, low: range[0], high: range[1], n: (brackets.get(s.label)?.n ?? 0) + 1 });
  }
  const all = [...brackets.values()];
  const inside = (b: (typeof all)[number], o: (typeof all)[number]) => o !== b && o.low <= b.low && o.high >= b.high && (o.low < b.low || o.high > b.high);
  const wide = all.filter((b) => !all.some((o) => inside(b, o))).sort((a, b) => a.low - b.low || a.high - b.high);
  for (const b of all) if (!wide.includes(b)) wide.find((o) => inside(b, o))!.n += b.n;
  const at = mid ? wide.findIndex((b) => b.low <= mid.amount && mid.amount <= b.high) : -1;
  const spend = mine.length >= ENOUGH_ANSWERS
    ? { currency: currency!, typical: mid.amount, label: mid.label, n: mine.length, dist: wide.map(({ label, n }) => ({ label, n })), ...(at >= 0 ? { at } : {}) }
    : null;

  // Meal: only worth saying when one meal is most of the visits.
  const meals = new Map<string, number>();
  for (const r of reviews) {
    const m = r.details?.meal_type;
    if (typeof m === "string" && /^(breakfast|brunch|lunch|dinner)$/i.test(m)) meals.set(m, (meals.get(m) ?? 0) + 1);
  }
  const mealTotal = [...meals.values()].reduce((a, b) => a + b, 0);
  const topMeal = [...meals].sort((a, b) => b[1] - a[1])[0];
  const meal = topMeal && mealTotal >= 8 && topMeal[1] / mealTotal >= 0.6 ? { answer: topMeal[0], n: topMeal[1], of: mealTotal } : null;

  // Booking: the most common answer, leaving out "Not sure".
  const bookings = new Map<string, number>();
  for (const r of reviews) {
    const b = r.details?.reservation;
    if (typeof b === "string" && b.length <= 40 && !/not sure/i.test(b)) bookings.set(b, (bookings.get(b) ?? 0) + 1);
  }
  const bookingTotal = [...bookings.values()].reduce((a, b) => a + b, 0);
  const topBooking = [...bookings].sort((a, b) => b[1] - a[1])[0];
  const booking = topBooking && bookingTotal >= ENOUGH_ANSWERS ? { answer: topBooking[0], n: topBooking[1], of: bookingTotal } : null;

  const dogs = { yes: 0, no: 0 };
  for (const r of reviews) {
    if (DOGS_NO.test(r.text)) dogs.no++;
    else if (DOGS_YES.test(r.text)) dogs.yes++;
  }

  // A review can land on both sides: "a little pricey, but the portions are huge".
  const worth = { yes: 0, no: 0 };
  for (const r of reviews) {
    if (WORTH_YES.test(r.text)) worth.yes++;
    if (WORTH_NO.test(r.text)) worth.no++;
  }

  return {
    booking,
    dogs,
    worth,
    food: score(reviews, "food"),
    service: score(reviews, "service"),
    atmosphere: score(reviews, "atmosphere"),
    spend,
    noise: middle(reviews, "noise_level", noiseRank, NOISE.length),
    wait: middle(reviews, "wait_time", waitRank, 5, waitStep),
    parking: middle(reviews, "parking_space", parkingRank, 3),
    meal,
    patio: reviews.filter((r) => /outdoor|patio|terrace/i.test(String(r.details?.seating_type ?? ""))).length,
  };
}

/** Goes up when the summary's shape changes. Old ones are rebuilt from what is already saved. */
export const SUMMARY_VERSION = 6;

export type Summary = {
  v: number;
  /** Reviews read for the dish counts. */
  read: number;
  dishes: { name: string; backers: number; score: number; photo: string | null; fits?: Fits }[];
  facts: Facts;
};

export function summarize(analysis: Analysis, reviews: Review[]): Summary {
  return {
    v: SUMMARY_VERSION,
    read: analysis.reviewsRead,
    // Three would do for the list of best dishes. Eight, so a diet can still find one that fits.
    // Sides, sauces and "the sushi" stay on the place's own page: nobody crosses town for garlic sauce.
    dishes: (analysis.dishes.some((d) => !d.extra) ? analysis.dishes.filter((d) => !d.extra) : analysis.dishes).slice(0, 8).map((d) => ({ name: d.name, backers: d.fans + (d.general?.fans ?? 0), score: d.score, photo: d.photos[0]?.url ?? null, fits: d.fits ?? fromName(d.name) })),
    facts: factsOf(reviews),
  };
}

// ---------- "The usual": our unit for price

export type Usual = { currency: string; amount: number; places: number; /** How far out we had to look for three places, in km. */ km?: number };

/**
 * One usual is what a meal for one typically costs around here: the middle of the typical spend
 * at each nearby place we have read. It takes three places before we call anything usual.
 */
export function usualOf(spends: (Spend | null | undefined)[]): Usual | null {
  const known = spends.filter((s): s is Spend => !!s);
  const byCurrency = new Map<string, number[]>();
  for (const s of known) byCurrency.set(s.currency, [...(byCurrency.get(s.currency) ?? []), s.typical]);
  const top = [...byCurrency].sort((a, b) => b[1].length - a[1].length)[0];
  if (!top || top[1].length < 3) return null;
  return { currency: top[0], amount: median(top[1].sort((a, b) => a - b)), places: top[1].length };
}

/** A place's price in usuals: 0.7 is cheap for the area, 1.0 typical, 1.8 a splurge. */
export const inUsuals = (spend: Spend | null | undefined, usual: Usual | null): number | null =>
  spend && usual && spend.currency === usual.currency && usual.amount > 0 ? Math.round((spend.typical / usual.amount) * 10) / 10 : null;

// ---------- Ranking places against each other

/**
 * Stars, adjusted for how many people gave them, so 4.9 from 12 people doesn't beat 4.7 from 3,000.
 * Every place starts with `weight` imaginary reviews at the local average and earns its way from there.
 */
export function adjusted(rating: number | null, reviews: number | null, average: number, weight = 60): number | null {
  if (rating === null) return null;
  const n = Math.max(0, reviews ?? 0);
  return Math.round(((n * rating + weight * average) / (n + weight)) * 100) / 100;
}

/** Good food for the money: the food score, less half a star for every doubling of the price. */
export function valueOf(quality: number | null, spend: Spend | null | undefined, usual: Usual | null, worth?: { yes: number; no: number }): number | null {
  if (quality === null || !spend || !usual || spend.currency !== usual.currency) return null;
  // What reviewers say about the price nudges it by up to 0.4 of a star. A handful of mentions barely moves it.
  const said = worth ? (0.4 * (worth.yes - worth.no)) / (worth.yes + worth.no + 6) : 0;
  return Math.round((quality - 0.5 * Math.log2(spend.typical / usual.amount) + said) * 100) / 100;
}
