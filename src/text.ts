// Small text helpers: comparing dish names and pulling real quotes out of reviews.

export const fold = (s: string) =>
  s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

export const words = (s: string) =>
  fold(s).replace(/&/g, " and ").replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);

const FILLER = new Set(["the", "a", "an", "their", "our", "my", "some", "of", "with", "and", "n"]);
// "small fries", "half a dozen falafels" and "a side of rice" are the fries, the falafel and the rice.
const SIZE = new Set(["small", "medium", "large", "half", "dozen", "side", "order", "piece", "pc", "portion", "serving"]);
// Praise is not part of the name either: "great ramen" is the ramen.
export const PRAISE = new Set(["great", "good", "best", "amazing", "delicious", "awesome", "excellent", "tasty", "fantastic", "incredible", "perfect", "favorite", "favourite", "yummy", "nice", "famous", "authentic", "wonderful", "lovely", "solid", "decent"]);
// Two words reviewers use for one thing. A "veg thali", a "veggie thali", a "vegetarian thali" and a
// "vegetable thali" are one line on the menu. "Vegan" is left alone: that one is a different dish.
const SAME: Record<string, string> = { platter: "plate", veggie: "veg", veggy: "veg", vegetarian: "veg", vegetable: "veg" };
// Words whose plural only adds an s, though they look like "sandwiches".
const KEEPS_E = new Set(["quiches", "ceviches", "brioches"]);

function singular(w: string): string {
  if (w.length > 4 && w.endsWith("ies")) return w.slice(0, -3) + "y";
  if (w.length > 4 && w.endsWith("oes")) return w.slice(0, -2);
  // "sandwiches", "knishes", "bento boxes".
  if (w.length > 4 && /(ch|sh|x)es$/.test(w) && !KEEPS_E.has(w)) return w.slice(0, -2);
  // "thalis", "rotis" and "lassis" lose their s like anything else. Not "hummus" or "swiss".
  if (w.length > 3 && w.endsWith("s") && !/(ss|us)$/.test(w)) return w.slice(0, -1);
  return w;
}

/** A word as it is compared: one of them, and the usual word for it. */
const plain = (w: string) => {
  const one = singular(w);
  return SAME[one] ?? one;
};

/** "The Birria Tacos" and "birria taco" get the same key. Used to match names, never shown. */
export function dishKey(name: string): string {
  // "tonkotsu ramen with extra chashu" is still the tonkotsu ramen.
  const base = name.replace(/\s+(with|w\/)\s.*$/i, "");
  const kept = words(base).filter((w) => !FILLER.has(w)).map(plain);
  const named = kept.filter((w) => !SIZE.has(w) && !PRAISE.has(w) && !/^\d+$/.test(w));
  // "Side order" on its own is still something, just not much.
  return (named.length ? named : kept).join(" ");
}

/** Tidy text from the source so quotes can be matched character for character later. */
export function clean(s: string): string {
  return s
    .replace(/[\u2018\u2019\u02bc]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Menu-style capitals: "Tonkotsu Ramen" and "tonkotsu ramen" both become "Tonkotsu ramen".
 * Short all-caps words (BBQ, BLT) stay as they are.
 */
export function sentenceCase(s: string): string {
  let t = s.trim().replace(/\s+/g, " ");
  if (!t) return t;
  if (t.length > 5 && t === t.toUpperCase()) t = t.toLowerCase();
  const parts = t.split(" ");
  const titled = parts.length > 1 && parts.every((w) => !/^[a-z]/.test(w));
  if (!titled && t !== t.toLowerCase()) return t[0].toUpperCase() + t.slice(1);
  if (SHORT.has(t.toLowerCase())) return t.toUpperCase();
  const out = parts.map((w) => (/^[A-Z]{2,4}$/.test(w) || SHORT.has(w.toLowerCase()) ? w.toUpperCase() : w.toLowerCase())).join(" ");
  return out[0].toUpperCase() + out.slice(1);
}

// Initials the model hands back in lowercase.
const SHORT = new Set(["blt", "bbq", "pb&j", "ipa"]);

/** How much of a text's lettering is Latin script. The page is in English, so quotes it can show lead. */
export function latinShare(text: string): number {
  const letters = text.match(/\p{L}/gu)?.length ?? 0;
  return letters ? (text.match(/\p{Script=Latin}/gu)?.length ?? 0) / letters : 1;
}

type Span = { start: number; end: number };

function sentenceSpans(text: string): Span[] {
  const spans: Span[] = [];
  const re = /[^.!?]*[.!?]+["')]*\s*|[^.!?]+$/g;
  for (let m = re.exec(text); m && m[0]; m = re.exec(text)) spans.push({ start: m.index, end: m.index + m[0].length });
  return spans;
}

export function sentences(text: string): string[] {
  return sentenceSpans(text).map((s) => text.slice(s.start, s.end).trim()).filter(Boolean);
}

const MAX_QUOTE = 220;

/** Keeps a quote readable: a long ramble is cut around the part that matters. */
function window(text: string, from: number, to: number, focus: number): string {
  const whole = text.slice(from, to).trim();
  if (whole.length <= MAX_QUOTE) return whole;
  let start = Math.max(from, focus - 50);
  if (start > from) start = text.indexOf(" ", start) + 1 || start;
  let end = Math.min(to, start + MAX_QUOTE);
  if (end < to) end = Math.max(text.lastIndexOf(" ", end), start + 100);
  return (start > from ? "…" : "") + text.slice(start, end).trim().replace(/[,;:]+$/, "") + (end < to ? "…" : "");
}

/**
 * Does this stretch of a review say the dish's name? Plurals count, and so does a name written
 * as one word or as two: "crabcakes" for crab cakes, "god father" for the Godfather.
 */
function says(text: string, need: string[]): boolean {
  if (!need.length) return false;
  const list = words(text).map(plain);
  const have = new Set(list);
  list.forEach((w, i) => i && have.add(list[i - 1] + w));
  return need.every((w) => have.has(w)) || have.has(need.join(""));
}

/** Does a quote name the dish it would sit under? One that doesn't is shown after the ones that do. */
export const mentions = (text: string, dish: string) => says(text, dishKey(dish).split(" ").filter(Boolean));

/**
 * The reviewer's own words about a dish. The model points at a phrase; we find it in the review
 * and show the whole sentence it sits in. The model sometimes rewords, so when the phrase isn't
 * really there we fall back to the sentence that names the dish, and to nothing if there isn't one.
 */
export function findQuote(text: string, quote: string, dish: string): string | null {
  const spans = sentenceSpans(text);
  const need = dishKey(dish).split(" ").filter(Boolean);
  const names = (s: Span) => says(text.slice(s.start, s.end), need);
  const wanted = clean(quote).replace(/^["'\s…]+|["'\s.…!?]+$/g, "");
  if (wanted.length >= 6 && spans.length) {
    const at = text.toLowerCase().indexOf(wanted.toLowerCase());
    if (at >= 0) {
      const found = (i: number) => (i < 0 ? spans.length - 1 : i);
      const first = found(spans.findIndex((s) => at < s.end));
      const last = Math.max(first, found(spans.findIndex((s) => at + wanted.length <= s.end)));
      // The phrase the model picks is often the verdict: "It was delicious." What "it" is was said
      // in the sentence before, or comes in the one after. Without that the quote could be about
      // anything, so the sentence with the name in it is shown too.
      let from = first, to = last;
      if (need.length && !spans.slice(first, last + 1).some(names)) {
        if (first > 0 && names(spans[first - 1])) from = first - 1;
        else if (last + 1 < spans.length && names(spans[last + 1])) to = last + 1;
      }
      if (from === first && to === last) return window(text, spans[first].start, spans[last].end, at);
      // If the two together run long, the cut is made around the name, not around the verdict.
      const named = from < first ? spans[from] : spans[to];
      const name = text.slice(named.start, named.end).toLowerCase().indexOf(need[0].slice(0, 4));
      return window(text, spans[from].start, spans[to].end, named.start + Math.max(0, name));
    }
  }
  for (const s of spans) if (names(s)) return window(text, s.start, s.end, s.start);
  return null;
}

/** Google review photo links carry their size at the end ("=w150-h150-k-no"). Ask for a bigger one. */
export function sized(url: string, width: number): string {
  if (!/googleusercontent\.com|ggpht\.com/.test(url)) return url;
  const at = url.lastIndexOf("=");
  const base = at > url.lastIndexOf("/") ? url.slice(0, at) : url;
  return `${base}=w${width}-h${Math.round(width * 0.75)}-k-no`;
}

export function slug(name: string): string {
  return words(name).join("-").slice(0, 60) || "place";
}

// ---------- Finding a place by its name, as it is typed

/**
 * A database pattern for one typed word that finds it with or without accents. The database can't
 * see past an accent, so the letters that carry them become "any one letter": "baton" looks for
 * "b_t_n" and turns up Bâton. That lets a few strangers in, which `nameHas` then turns away.
 */
export const looseLike = (word: string) => `%${word.replace(/[aeiouycn]/g, "_")}%`;

/** Does a place's name hold every typed word? "fez sha" finds "Mr. Fez Shawarma (Downtown)". */
export function nameHas(name: string, typed: string[]): boolean {
  const have = words(name).join(" ");
  return typed.length > 0 && typed.every((w) => have.includes(w));
}
