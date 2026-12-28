// One restaurant, start to finish: read reviews, tag them, count, rank.

import { dietTalk, noteDiets } from "./diet.ts";
import { families } from "./family.ts";
import { buildDishes, forTwo, namesByKey, placePhotos, specific, verdict } from "./rank.ts";
import { fetchReviews, type Source, type Spend } from "./serp.ts";
import { groupTips, tagReviews, writeWhy, type Ask } from "./tag.ts";
import { dishKey } from "./text.ts";
import type { Analysis, Dish, Place, Review, Tagged, Topic } from "./types.ts";

export type Progress =
  | { stage: "reviews"; count: number }
  | { stage: "reading"; done: number; of: number; count: number }
  | { stage: "ranking" };

export const REVIEWS_WANTED = 100;

/** Goes up whenever the counting changes enough that places already read should be counted again. */
export const VERSION = 6;

/** Goes up when the prompt that tags reviews changes, so tags from the old prompt aren't reused. */
export const TAGS_VERSION = 1;

/**
 * What the model said about a set of reviews. Kept with them, so when only the counting
 * changes, a place can be counted again at once, without the model and without waiting.
 */
export type Tags = {
  v: number;
  tagged: Tagged[];
  tips: { review: number; text: string }[];
  /** The tips after grouping. Missing if that step failed, so it gets another go next time. */
  tipList?: { text: string; count: number }[];
  read: number;
};

export type Fetched = { reviews: Review[]; topics: Topic[]; tags?: Tags };

export async function analyze(
  place: Place,
  deps: {
    source: Source; ask: Ask; spend?: Spend; model: string; now?: number;
    /** A second model for the diet question, if there is a better one for it. */
    askDiets?: Ask;
    /** Reviews from an earlier read. With these, the review source isn't asked again. */
    saved?: Fetched | null;
    /** Called with reviews to keep: `fresh` when just fetched, not when only the tags were added. */
    keep?: (fetched: Fetched, fresh: boolean) => Promise<void>;
    /** "Why" lines from the last count, by dish key, so a recount doesn't ask for them again. */
    whys?: Record<string, string>;
    /** Diet notes from the last count, by dish key, for the same reason. */
    fits?: Record<string, Dish["fits"]>;
  },
  onProgress?: (p: Progress) => void,
): Promise<Analysis> {
  let fetched = deps.saved ?? null;
  if (!fetched) {
    fetched = await fetchReviews(deps.source, place.dataId, REVIEWS_WANTED, deps.spend, (count) =>
      onProgress?.({ stage: "reviews", count }),
    );
    if (fetched.reviews.length) await deps.keep?.(fetched, true).catch(() => {});
  }
  const held = fetched;
  return rankReviews(
    place, held.reviews, held.topics,
    {
      ...deps,
      tags: held.tags?.v === TAGS_VERSION ? held.tags : null,
      onTags: (tags) => deps.keep?.({ ...held, tags }, false).catch(() => {}),
    },
    onProgress,
  );
}

/** Everything after the reviews are in hand. Separate so it can run on saved reviews. */
export async function rankReviews(
  place: Place,
  reviews: Review[],
  topics: Topic[],
  deps: {
    ask: Ask; model: string; now?: number;
    askDiets?: Ask;
    /** Tags from an earlier read of these same reviews. With them the model isn't asked to read again. */
    tags?: Tags | null;
    onTags?: (tags: Tags) => Promise<void> | void;
    whys?: Record<string, string>;
    fits?: Record<string, Dish["fits"]>;
  },
  onProgress?: (p: Progress) => void,
): Promise<Analysis> {
  const now = deps.now ?? Date.now();
  let tags = deps.tags ?? null;
  let learned = false;
  if (!tags) {
    onProgress?.({ stage: "reading", done: 0, of: 1, count: reviews.length });
    const fresh = await tagReviews(deps.ask, place, reviews, (done, of) =>
      onProgress?.({ stage: "reading", done, of, count: reviews.length }),
    );
    if (reviews.length && !fresh.read) throw new Error("The reviews came back but couldn't be read. Try again in a minute.");
    tags = { v: TAGS_VERSION, tagged: fresh.tagged, tips: fresh.tips, read: fresh.read };
    learned = true;
  }
  const { tagged, tips, read } = tags;
  onProgress?.({ stage: "ranking" });
  if (!tags.tipList) {
    const grouped = await groupTips(deps.ask, place, tips);
    if (grouped) {
      tags = { ...tags, tipList: grouped };
      learned = true;
    }
  }
  // Only a complete read is worth keeping. A partial one should get another try.
  if (learned && read === reviews.length) await deps.onTags?.(tags);

  // Dishes a reviewer ticked as "recommended" when Google asked are votes too.
  const votes = [...tagged, ...recommended(reviews, tagged)];
  const names = [...namesByKey(votes)].map(([key, spellings]) => {
    const [shown] = [...spellings].sort((a, b) => b[1] - a[1])[0];
    return { key, shown, count: [...spellings.values()].reduce((a, b) => a + b, 0) };
  });
  const { groups, heads } = families(names, topics);
  const tipList = tags.tipList ?? [];

  const { dishes, skip } = buildDishes(reviews, votes, groups, topics, now, heads);
  for (const d of dishes) d.why = deps.whys?.[dishKey(d.name)] ?? d.why;
  await writeWhy(deps.ask, place, dishes);
  for (const d of [...dishes, ...skip]) {
    const kept = deps.fits?.[dishKey(d.name)];
    if (kept) d.fits = { ...kept };
  }
  const noted = await noteDiets(deps.askDiets ?? deps.ask, place, [...dishes, ...skip], reviews);

  const taken = new Set(dishes.flatMap((d) => d.photos.map((p) => p.url)));
  const dates = reviews.map((r) => r.date).filter((d): d is string => !!d).sort();
  return {
    version: VERSION,
    place,
    reviewsRead: read,
    newest: dates.at(-1) ?? null,
    oldest: dates[0] ?? null,
    verdict: verdict(dishes),
    dishes,
    skip,
    tips: tipList,
    forTwo: forTwo(dishes),
    diets: noted ? "model" : "names",
    dietTalk: dietTalk(reviews),
    photos: placePhotos(reviews, taken),
    createdAt: new Date(now).toISOString(),
    model: deps.model,
  };
}

/**
 * Google asks reviewers which dishes they recommend. The answer is a comma-separated line of menu
 * names: each is a rave from that review, unless the review already talks about that dish.
 */
export function recommended(reviews: Review[], tagged: Tagged[]): Tagged[] {
  const out: Tagged[] = [];
  const had = new Set(tagged.map((t) => `${t.review}:${dishKey(t.name)}`));
  reviews.forEach((r, review) => {
    const line = r.details?.recommended_dishes;
    if (typeof line !== "string" || (r.rating !== null && r.rating < 4)) return;
    for (const raw of line.split(/[,;\n]/)) {
      const name = raw.trim();
      const key = dishKey(name);
      // Without commas several menu names run together ("Mixed Plate Beef Shawarma"): too long to trust.
      if (!key || key.split(" ").length > 4 || !specific(name) || had.has(`${review}:${key}`)) continue;
      had.add(`${review}:${key}`);
      out.push({ review, name: name.toLowerCase(), feel: "love", quote: "", course: "other" });
    }
  });
  return out;
}
