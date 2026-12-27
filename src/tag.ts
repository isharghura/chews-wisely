// The model's part of the job: say which menu items each review talks about and how the
// reviewer felt, group names that mean the same dish, and write the short "why" lines.
// It never counts anything. See rank.ts for that.

import { specific } from "./rank.ts";
import { dishKey, sentenceCase } from "./text.ts";
import type { Course, Dish, Feel, Group, Place, Review, Tagged } from "./types.ts";

/**
 * Runs one prompt and returns the model's JSON. Swappable, so tests don't need a model.
 * `attempt` is 0 the first time and counts up on retries, so a retry can be run a little differently.
 */
export type Ask = (system: string, user: string, schema: object, maxTokens: number, attempt?: number) => Promise<unknown>;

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

  async function worker(): Promise<void> {
    for (let b = next++; b < batches.length; b = next++) {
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
        } catch {
          // fall through to the retry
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
  return { tagged: results.flatMap((r) => r.tagged), tips: results.flatMap((r) => r.tips), read };
}

// ---------- Step 2: which names are the same dish

const GROUP_SCHEMA = {
  type: "object",
  properties: {
    same: {
      type: "array",
      items: {
        type: "object",
        properties: { name: { type: "string" }, names: { type: "array", items: { type: "string" } } },
        required: ["name", "names"],
      },
    },
    categories: { type: "array", items: { type: "string" } },
  },
  required: ["same", "categories"],
};

type Name = { key: string; shown: string; count: number };

/**
 * One-word names that head two or more longer names ("ramen" beside "tonkotsu ramen" and
 * "shoyu ramen") may be a category and not a dish. Only these are put to the model as possible
 * categories: asked about every name, it calls far too many of them one.
 */
export function categoryCandidates(names: Name[]): Name[] {
  const longer = names.map((n) => n.key.split(" ")).filter((w) => w.length > 1);
  return names.filter((n) => !n.key.includes(" ") && longer.filter((w) => w[0] === n.key || w.at(-1) === n.key).length >= 2);
}

/** Two spellings of one word, like "phad thai" and "pad thai". */
function closeSpelling(a: string, b: string): boolean {
  if (Math.min(a.length, b.length) < 6 || Math.abs(a.length - b.length) > 2) return false;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = row;
  }
  return prev[b.length] <= 2;
}

/** A short form and its long form share all the short one's words: "tonkotsu" and "tonkotsu ramen". */
function sameWords(a: string, b: string): boolean {
  const x = a.split(" ");
  const y = new Set(b.split(" "));
  const [small, big] = x.length <= y.size ? [x, y] : [b.split(" "), new Set(x)];
  return small.every((w) => big.has(w)) || closeSpelling(a, b);
}

/** `names` is key to the spelling reviewers used most, with how many reviews used it. */
export async function groupNames(ask: Ask, place: Place, names: Name[]): Promise<Group[]> {
  const top = [...names].sort((a, b) => b.count - a.count).slice(0, 40);
  if (top.length < 2) return [];
  const maybe = categoryCandidates(top);
  const prompt = `${about(place)}

These are names reviewers used for things on the menu, with how many reviews used each.

Find names that mean the same menu item: a different spelling, a plural, an abbreviation, a different word order, or a shorter way of saying the same thing ("tonkotsu" and "tonkotsu ramen" at a ramen shop, "karaage" and "karaage chicken").
Do not join different items. A name with an extra describing word is usually its own item ("black garlic tonkotsu" is not "tonkotsu ramen", "spicy miso ramen" is not "miso ramen"), and a topping is not the dish it goes on ("chashu" is not "chashu rice bowl"). When unsure, leave them apart.

Answer with:
- "same": one entry per group of two or more names that mean the same item. "name" is the clearest name for the item, "names" are the names from the list, written exactly as listed. Leave out names that have no twin.
- "categories": ${maybe.length ? `of these names only: ${maybe.map((n) => `"${n.shown}"`).join(", ")}. List the ones that are a whole category of dishes here and not one item you could order (like "ramen" at a ramen shop or "tacos" at a taqueria). A name that is one specific item stays out.` : "an empty list."}

${top.map((n) => `- ${n.shown} (${n.count})`).join("\n")}`;

  let raw: unknown;
  try {
    raw = await ask("You tidy up lists of restaurant menu items." + COMPACT, prompt, GROUP_SCHEMA, 1200);
  } catch {
    return [];
  }
  const answer = asObject(raw);
  if (!answer) return [];
  const known = new Map(top.map((n) => [n.key, n]));
  const keysOf = (v: unknown): string[] => [
    ...new Set((Array.isArray(v) ? v : []).map((n) => (typeof n === "string" ? dishKey(n.replace(/\s*\(\d+\)\s*$/, "")) : "")).filter((k) => known.has(k))),
  ];
  const allowed = new Set(maybe.map((n) => n.key));
  const generic = new Set(keysOf(answer.categories).filter((k) => allowed.has(k)));
  const used = new Set<string>(generic);
  const groups: Group[] = [...generic].map((k) => ({ name: sentenceCase(known.get(k)!.shown), keys: [k], generic: true, course: null }));
  for (const g of Array.isArray(answer.same) ? answer.same : []) {
    // The name reviewers used most leads; the rest must be forms of it, or they were put here by mistake.
    const members = keysOf(g?.names).filter((k) => !used.has(k)).sort((a, b) => known.get(b)!.count - known.get(a)!.count);
    const keys = members.filter((k, i) => i === 0 || sameWords(k, members[0]));
    if (keys.length < 2) continue;
    keys.forEach((k) => used.add(k));
    const named = typeof g?.name === "string" ? g.name.trim() : "";
    // The model's name is used only if it is one of the forms too, not something it made up.
    const name = named.length > 1 && named.length <= 60 && keys.some((k) => sameWords(dishKey(named), k)) ? named : known.get(keys[0])!.shown;
    groups.push({ name: sentenceCase(name), keys, generic: false, course: null });
  }
  return groups;
}

// ---------- Step 3: similar tips said by several people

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

export async function groupTips(ask: Ask, place: Place, tips: { review: number; text: string }[]): Promise<{ text: string; count: number }[]> {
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
    return [];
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

// ---------- Step 4: why people order it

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
  const top = dishes.slice(0, 6).filter((d) => d.quotes.length);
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
