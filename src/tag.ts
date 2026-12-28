// The model's part of the job: say which menu items each review talks about and how the
// reviewer felt, tidy the tips, and write the short "why" lines.
// It never counts anything (rank.ts) and doesn't decide which names are one dish (family.ts).

import { specific } from "./rank.ts";
import { dishKey } from "./text.ts";
import type { Course, Dish, Feel, Place, Review, Tagged } from "./types.ts";

/**
 * Runs one prompt and returns the model's JSON. Swappable, so tests don't need a model.
 * `attempt` is 0 the first time and counts up on retries, so a retry can be run a little differently.
 */
export type Ask = (system: string, user: string, schema: object, maxTokens: number, attempt?: number) => Promise<unknown>;

/**
 * The model runs on a free daily allowance. When it is gone every call fails at once,
 * and nothing will work until it resets at midnight UTC.
 */
export class OutForToday extends Error {
  constructor() {
    super("Today's free reading is used up. It starts again around midnight UTC. Places already read still open.");
  }
}
export const outForToday = (e: unknown) => /daily free allocation|\b4006\b/i.test(e instanceof Error ? e.message : String(e));

const FEELS: Feel[] = ["love", "like", "mixed", "bad"];
const COURSES: Course[] = ["starter", "main", "side", "dessert", "drink", "other"];

// Indented JSON is slower to write and costs more, for nothing.
const COMPACT = " You answer with compact JSON only: no line breaks, no indentation.";

const about = (p: Place) => `Restaurant: ${p.name}${p.type ? ` (${p.type})` : ""}${p.address ? `, ${p.address}` : ""}`;

/** Models wrap JSON in prose or code fences often enough to plan for it. */
export function asObject(raw: unknown): Record<string, any> | null {
  if (raw && typeof raw === "object") return raw as Record<string, any>;
  if (typeof raw !== "string") return null;
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(raw.slice(start, end + 1));
  } catch {
    return null;
  }
}

// ---------- Step 1: who said what

const TAG_SYSTEM = "You read restaurant reviews and note what each reviewer says about specific things on the menu." + COMPACT;

const TAG_SCHEMA = {
  type: "object",
  properties: {
    reviews: {
      type: "array",
      items: {
        type: "object",
        properties: {
          i: { type: "integer" },
          items: {
            type: "array",
            items: {
              type: "object",
              properties: {
                name: { type: "string" },
                feel: { type: "string", enum: FEELS },
                course: { type: "string", enum: COURSES },
                quote: { type: "string" },
              },
              required: ["name", "feel", "course", "quote"],
            },
          },
          tip: { type: "string" },
        },
        required: ["i", "items", "tip"],
      },
    },
  },
  required: ["reviews"],
};

const MAX_REVIEW = 900; // characters of each review the model sees

export function tagPrompt(place: Place, reviews: Review[], offset: number): string {
  const lines = reviews.map((r, i) => {
    const text = r.text.length > MAX_REVIEW ? r.text.slice(0, MAX_REVIEW) + "…" : r.text;
    return `[${offset + i}] (${r.rating ?? "?"} stars) ${text}`;
  });
  return `${about(place)}

For each review below, list the specific food and drink items the reviewer talks about.

Rules:
- "name": the item as you would say it when ordering, in lowercase, without praise words ("spicy rigatoni", not "amazing spicy rigatoni"). Use the most specific name the reviewer gives.
- Only things a person could order by themselves. Skip sauces and toppings, and vague words such as food, meal, dinner, menu, everything, drinks, portions.
- "feel": "love" if they rave about it or tell others to get it, "like" if they are positive, "mixed" if lukewarm or good with a catch, "bad" if they disliked it. If they only list what they ate with no opinion, use "like" for a 4 or 5 star review and leave the item out otherwise.
- "course": starter, main, side, dessert, drink or other.
- "quote": a short phrase from the review about that item, copied character for character. At most 8 words. It is only used to find the sentence.
- "tip": practical advice for a visitor that this review itself gives (waits, reservations, payment, parking, best time to go, what to ask for), in your own words, at most 14 words. Most reviews have none: then use "". Never make one up, and opinions about the food are not tips.
- "i" is the number in square brackets. Leave out reviews that name no items and have no tip.

Reviews:
${lines.join("\n")}`;
}

export type TagResult = { tagged: Tagged[]; tips: { review: number; text: string }[] };

const SMALL = new Set(["with", "that", "they", "there", "this", "from", "have", "your", "them", "then", "when", "will", "just", "very", "more", "some", "here", "also", "into", "only"]);
const content = (s: string) => dishKey(s).split(" ").filter((w) => w.length >= 4 && !SMALL.has(w));

/** A tip has to come from the review. The model invents one now and then; those share no words with it. */
export function grounded(tip: string, review: string): boolean {
  const said = new Set(content(review));
  return content(tip).some((w) => said.has(w));
}

export function parseTagged(raw: unknown, offset: number, count: number, reviews?: Review[]): TagResult {
  const out: TagResult = { tagged: [], tips: [] };
  const list = asObject(raw)?.reviews;
  if (!Array.isArray(list)) return out;
  for (const r of list) {
    const i = Number(r?.i);
    if (!Number.isInteger(i) || i < offset || i >= offset + count) continue;
    for (const it of Array.isArray(r.items) ? r.items : []) {
      const name = typeof it?.name === "string" ? it.name.trim() : "";
      if (!name || !specific(name) || !dishKey(name)) continue;
      out.tagged.push({
        review: i,
        name,
        feel: FEELS.includes(it.feel) ? it.feel : "like",
        quote: typeof it.quote === "string" ? it.quote : "",
        course: COURSES.includes(it.course) ? it.course : "other",
      });
    }
    const tip = typeof r.tip === "string" ? r.tip.trim() : "";
    const source = reviews?.[i - offset]?.text;
    if (tip.length > 8 && tip.length < 140 && !/^(none|n\/a|no tip)/i.test(tip) && (source === undefined || grounded(tip, source))) {
      out.tips.push({ review: i, text: tip });
    }
  }
  return out;
}

// Small batches: each answer comes back sooner, and a bad one costs little to redo.
const BATCH = 10;
// Cloudflare lets one request hold six connections open at a time.
const AT_ONCE = 6;

export async function tagReviews(
  ask: Ask,
  place: Place,
  reviews: Review[],
  onBatch?: (done: number, of: number) => void,
): Promise<TagResult & { read: number }> {
  const batches: { offset: number; slice: Review[] }[] = [];
  for (let i = 0; i < reviews.length; i += BATCH) batches.push({ offset: i, slice: reviews.slice(i, i + BATCH) });
  const results: TagResult[] = [];
  let next = 0;
  let done = 0;
  let read = 0;
  let out = false;

  async function worker(): Promise<void> {
    for (let b = next++; b < batches.length && !out; b = next++) {
      const { offset, slice } = batches[b];
      const prompt = tagPrompt(place, slice, offset);
      // Enough room for a full answer, and not much more: now and then the model gets stuck
      // repeating itself, and this is what stops it. The retry runs with different settings.
      const room = 250 + slice.length * 90;
      let result: TagResult | null = null;
      for (let attempt = 0; attempt < 2 && !result; attempt++) {
        try {
          const raw = await ask(TAG_SYSTEM, prompt, TAG_SCHEMA, room, attempt);
          if (asObject(raw)) result = parseTagged(raw, offset, slice.length, slice);
        } catch (e) {
          // Out for the day: a retry can't help, and neither can the other batches.
          if (outForToday(e)) out = true;
          if (out) break;
        }
      }
      if (result) {
        read += slice.length;
        results.push(result);
      }
      onBatch?.(++done, batches.length);
    }
  }
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, batches.length) }, worker));
  // Half a read would be saved as if it were the whole thing. Better to stop and say so.
  if (out) throw new OutForToday();
  return { tagged: results.flatMap((r) => r.tagged), tips: results.flatMap((r) => r.tips), read };
}

// ---------- Step 2: similar tips said by several people

const TIPS_SCHEMA = {
  type: "object",
  properties: {
    tips: {
      type: "array",
      items: {
        type: "object",
        properties: { text: { type: "string" }, ids: { type: "array", items: { type: "integer" } } },
        required: ["text", "ids"],
      },
    },
  },
  required: ["tips"],
};

/** The five most useful tips, or null if the model couldn't be asked (so the caller knows to try again another time). */
export async function groupTips(ask: Ask, place: Place, tips: { review: number; text: string }[]): Promise<{ text: string; count: number }[] | null> {
  if (!tips.length) return [];
  const list = tips.slice(0, 60);
  const prompt = `${about(place)}

These are practical tips taken from separate reviews. Combine tips that say the same thing, and give the five most useful for someone about to visit.

For each: "text" is the tip in plain words, at most 14 words, no exclamation marks. "ids" are the numbers of the tips it combines. Leave out anything about how good the food is, and anything vague.

${list.map((t, i) => `${i + 1}. ${t.text}`).join("\n")}`;
  let raw: unknown;
  try {
    raw = await ask("You summarise visitor tips for a restaurant." + COMPACT, prompt, TIPS_SCHEMA, 800);
  } catch {
    return null;
  }
  const out: { text: string; count: number }[] = [];
  for (const t of Array.isArray(asObject(raw)?.tips) ? asObject(raw)!.tips : []) {
    const text = typeof t?.text === "string" ? plain(t.text).replace(/\.$/, "") : "";
    const ids: number[] = (Array.isArray(t?.ids) ? t.ids : []).map(Number).filter((n: number) => Number.isInteger(n) && n >= 1 && n <= list.length);
    // Count reviews, not tips: one person saying it twice is still one person.
    const count = new Set(ids.map((n) => list[n - 1].review)).size;
    if (text.length > 8 && count > 0) out.push({ text, count });
  }
  return out.sort((a, b) => b.count - a.count).slice(0, 5);
}

// ---------- Step 3: why people order it

const WHY_SCHEMA = {
  type: "object",
  properties: {
    why: {
      type: "array",
      items: { type: "object", properties: { id: { type: "integer" }, text: { type: "string" } }, required: ["id", "text"] },
    },
  },
  required: ["why"],
};

/** Our copy never uses em dashes, and the model is not to shout. */
export function plain(s: string): string {
  return s.replace(/\s*[\u2014\u2013]\s*/g, ", ").replace(/!+/g, ".").replace(/\s+/g, " ").replace(/^["']|["']$/g, "").trim();
}

export async function writeWhy(ask: Ask, place: Place, dishes: Dish[]): Promise<void> {
  // A dish that already has its line (kept from an earlier count) doesn't need another.
  const top = dishes.slice(0, 6).filter((d) => d.quotes.length && !d.why);
  if (!top.length) return;
  const prompt = `${about(place)}

For each dish below, write one sentence telling a first-time visitor what makes it worth ordering. Use only details found in these reviewers' words: taste, texture, size, what comes with it. At most 20 words.

Start with the detail itself, not with "People", "It" or the dish name. No hype words (best, amazing, fantastic, must-try), no exclamation marks, no mention of reviewers or reviews.
Example for a burger: "Two thin patties with crisp edges on a soft potato bun, with a tangy house sauce."
If the quotes give no concrete detail about a dish, use "" as its text.

${top.map((d, i) => `${i + 1}. ${d.name}\n${d.quotes.slice(0, 5).map((q) => `   - "${q.text}"`).join("\n")}`).join("\n")}`;
  let raw: unknown;
  try {
    raw = await ask("You write short, concrete descriptions of restaurant dishes." + COMPACT, prompt, WHY_SCHEMA, 1200);
  } catch {
    return;
  }
  for (const w of Array.isArray(asObject(raw)?.why) ? asObject(raw)!.why : []) {
    const d = top[Number(w?.id) - 1];
    const text = typeof w?.text === "string" ? plain(w.text) : "";
    if (d && text.length > 15 && text.length < 220 && !/^(people|reviewers|customers|it is|it's)\b/i.test(text)) d.why = text;
  }
}
