// One restaurant, start to finish: read reviews, tag them, count, rank.

import { buildDishes, forTwo, namesByKey, placePhotos, verdict } from "./rank.ts";
import { fetchReviews, type Source, type Spend } from "./serp.ts";
import { groupNames, groupTips, tagReviews, writeWhy, type Ask } from "./tag.ts";
import type { Analysis, Place, Review, Topic } from "./types.ts";

export type Progress =
  | { stage: "reviews"; count: number }
  | { stage: "reading"; done: number; of: number; count: number }
  | { stage: "ranking" };

export const REVIEWS_WANTED = 100;

/** Goes up whenever the counting changes enough that places already read should be counted again. */
export const VERSION = 2;

export type Fetched = { reviews: Review[]; topics: Topic[] };

export async function analyze(
  place: Place,
  deps: {
    source: Source; ask: Ask; spend?: Spend; model: string; now?: number;
    /** Reviews from an earlier read. With these, the review source isn't asked again. */
    saved?: Fetched | null;
    /** Called with freshly fetched reviews, so they can be kept. */
    keep?: (fetched: Fetched) => Promise<void>;
  },
  onProgress?: (p: Progress) => void,
): Promise<Analysis> {
  let fetched = deps.saved ?? null;
  if (!fetched) {
    fetched = await fetchReviews(deps.source, place.dataId, REVIEWS_WANTED, deps.spend, (count) =>
      onProgress?.({ stage: "reviews", count }),
    );
    if (fetched.reviews.length) await deps.keep?.(fetched).catch(() => {});
  }
  return rankReviews(place, fetched.reviews, fetched.topics, deps, onProgress);
}

/** Everything after the reviews are in hand. Separate so it can run on saved reviews. */
export async function rankReviews(
  place: Place,
  reviews: Review[],
  topics: Topic[],
  deps: { ask: Ask; model: string; now?: number },
  onProgress?: (p: Progress) => void,
): Promise<Analysis> {
  const now = deps.now ?? Date.now();
  onProgress?.({ stage: "reading", done: 0, of: 1, count: reviews.length });
  const { tagged, tips, read } = await tagReviews(deps.ask, place, reviews, (done, of) =>
    onProgress?.({ stage: "reading", done, of, count: reviews.length }),
  );
  if (reviews.length && !read) throw new Error("The reviews came back but couldn't be read. Try again in a minute.");
  onProgress?.({ stage: "ranking" });

  const names = [...namesByKey(tagged)].map(([key, spellings]) => {
    const [shown] = [...spellings].sort((a, b) => b[1] - a[1])[0];
    return { key, shown, count: [...spellings.values()].reduce((a, b) => a + b, 0) };
  });
  const [groups, tipList] = await Promise.all([groupNames(deps.ask, place, names), groupTips(deps.ask, place, tips)]);

  const { dishes, skip } = buildDishes(reviews, tagged, groups, topics, now);
  await writeWhy(deps.ask, place, dishes);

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
    photos: placePhotos(reviews, taken),
    createdAt: new Date(now).toISOString(),
    model: deps.model,
  };
}
