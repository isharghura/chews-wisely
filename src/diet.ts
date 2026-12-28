// Which diets a dish fits.
//
// Two sources. The dish's own name, read by plain code, can rule a dish out ("chicken" isn't vegetarian)
// or take the menu's word for it ("vegan burger"). Then one small question to the model about how each
// dish is normally made, which is how "tonkotsu" becomes pork. Code has the last word on a "no".
//
// Nothing here knows what the kitchen does. The page says so every time a diet is on.

import { asObject, type Ask } from "./tag.ts";
import { fold, sentences } from "./text.ts";
import type { Dish, Place, Review } from "./types.ts";

export const DIETS = ["vegetarian", "vegan", "pescatarian", "halal", "gluten", "dairy", "nuts", "pork"] as const;
export type Diet = (typeof DIETS)[number];
/** "y" fits, "n" doesn't. A diet that's missing means we can't tell. */
export type Fits = Partial<Record<Diet, "y" | "n">>;

const any = (words: string) => new RegExp(`\\b(${words})\\b`);

// Words that only ever mean meat.
const MEAT = any(
  "chicken|beef|pork|lamb|bacon|ham|turkey|duck|veal|goat|mutton|pepperoni|prosciutto|chorizo|salami|brisket|rib ?eye|meat|pastrami|carnitas|al pastor|barbacoa|birria|chashu|char siu|tonkotsu|bulgogi|galbi|kalbi|oxtail|tripe|liver|venison|bison|rabbit|wagyu|pancetta|guanciale|mortadella|bratwurst|foie gras|keema|merguez",
);
// Words for a cut or a shape, which kitchens also make from plants: cauliflower wings, mushroom shawarma.
const MEAT_SHAPE = any("steak|ribs?|wings?|sausages?|meatballs?|shawarma|kebabs?|kabobs?|kebaps?|gyros?|donair|doner|karaage|hot ?dogs?|carbonara|bolognese|souvlaki");
const PLANT = any("tofu|cauliflower|jackfruit|seitan|tempeh|beyond|impossible|plant[- ]based|mock|soy|paneer|halloumi|falafel|mushrooms?|eggplant|aubergine|chickpeas?|lentils?");
const FISH = any(
  "fish|salmon|tuna|shrimps?|prawns?|crab|lobster|oysters?|clams?|mussels?|scallops?|squid|calamari|octopus|anchov(y|ies)|sardines?|cod|halibut|trout|eel|unagi|sashimi|seafood|caviar|roe|ceviche|poke|haddock|tilapia|mackerel|snapper|sea bass|takoyaki|nigiri|tobiko|ebi|pickerel|walleye|crawfish|conch",
);
const PORK = any(
  "pork|bacon|ham|prosciutto|pepperoni|chorizo|salami|carnitas|al pastor|chashu|char siu|tonkotsu|pancetta|guanciale|lardons?|carbonara|mortadella|bratwurst|spare ?ribs?|blt",
);
// "Coconut milk" and "peanut butter" aren't dairy.
const DAIRY = new RegExp(
  "\\b(cheese|cheesy|cheesecake|paneer|yogurt|yoghurt|latte|cappuccino|poutine|alfredo|mozzarella|parmesan|cheddar|feta|halloumi|ricotta|burrata|queso|gelato|ice cream|milkshake|tiramisu|lassi|ghee|custard|quesadilla|raita|tzatziki|labneh|carbonara|creme brulee|panna cotta|tres leches)\\b" +
    "|(?<!(coconut|oat|almond|soy|cashew|rice|peanut|nut|apple|cocoa) )\\b(milk|cream|creamy|butter|buttery)\\b",
);
const EGG = any("eggs?|omelettes?|omelets?|frittata|benedict|mayo|mayonnaise|aioli|meringue|quiche|carbonara|custard|french toast|shakshuka|tamago|egg ?rolls?");
const HONEY = any("honey");
const GLUTEN = any(
  "bread|buns?|toast|sandwich(es)?|burgers?|wraps?|pita|naan|roti|paratha|pasta|spaghetti|linguine|fettuccine|penne|rigatoni|lasagna|lasagne|ravioli|gnocchi|ramen|udon|dumplings?|gyoza|wontons?|pizza|pancakes?|waffles?|croissants?|bagels?|muffins?|cheesecake|cookies?|brownies?|pastry|pastries|donuts?|doughnuts?|baguette|ciabatta|focaccia|panini|subs?|burritos?|quesadillas?|tempura|katsu|schnitzel|breaded|fried chicken|couscous|bulgur|tabbouleh|tabouleh|seitan|croutons?|french toast|biscuits?|pretzels?|battered|fish and chips|samosas?|spring rolls?|egg ?rolls?|bao|blt|carbonara|bolognese|calzone|crepes?|tiramisu|baklava|hot ?dogs?",
);
const NUTS = any(
  "peanuts?|almonds?|cashews?|walnuts?|pistachios?|pecans?|hazelnuts?|macadamia|pine nuts?|nuts?|nutty|satay|pad thai|kung pao|baklava|praline|marzipan|nutella|pesto|frangipane",
);
const DRINK = any("beer|wine|rum|bourbon|whisky|whiskey|vodka|sake|tequila|cocktails?|margaritas?|mojitos?|sangria|soju|champagne|mimosas?|caesar cocktail|negroni|spritz|ipa|lager|stout|martini");

/** What the name alone settles. Mostly a "no"; a "yes" only when the menu says so in the name. */
export function fromName(name: string): Fits {
  const s = fold(name)
    .replace(/[^a-z0-9\s-]/g, " ")
    .replace(/\s+/g, " ")
    // Two that would trip the lists below: goat cheese has no goat in it, a lettuce wrap no bread.
    .replace(/\bgoat'?s? (cheese|milk)\b/g, "$1")
    .replace(/\blettuce wraps?\b/g, "lettuce");
  const out: Fits = {};
  // The menu's own word comes first: a "vegan chicken burger" is vegan.
  const vegan = /\bvegan\b/.test(s);
  const veg = vegan || /\b(vegetarian|veggie|veg)\b/.test(s);
  if (veg) Object.assign(out, { vegetarian: "y", pescatarian: "y", pork: "y" });
  if (vegan) Object.assign(out, { vegan: "y", dairy: "y" });
  if (/\bgluten[- ]free\b|\bgf\b/.test(s)) out.gluten = "y";
  if (/\bdairy[- ]free\b/.test(s)) out.dairy = "y";
  if (/\bnut[- ]free\b/.test(s)) out.nuts = "y";
  if (/\bhalal\b/.test(s)) out.halal = "y";

  const meat = MEAT.test(s) || (MEAT_SHAPE.test(s) && !PLANT.test(s));
  const fish = FISH.test(s);
  const no = (diet: Diet, when: boolean) => {
    if (when && out[diet] !== "y") out[diet] = "n";
  };
  no("vegetarian", meat || fish);
  no("vegan", meat || fish || DAIRY.test(s) || EGG.test(s) || HONEY.test(s));
  no("pescatarian", meat);
  no("pork", PORK.test(s));
  no("halal", PORK.test(s) || DRINK.test(s));
  no("dairy", DAIRY.test(s));
  no("gluten", GLUTEN.test(s));
  no("nuts", NUTS.test(s));
  return out;
}

// ---------- Asking the model how each dish is normally made

const FIELDS: Record<string, Diet> = {
  vegetarian: "vegetarian", vegan: "vegan", pescatarian: "pescatarian", halal: "halal",
  gluten_free: "gluten", dairy_free: "dairy", nut_free: "nuts", pork_free: "pork",
};
const ANSWER = { type: "string", enum: ["yes", "no", "unsure"] };
const DIET_SCHEMA = {
  type: "object",
  properties: {
    dishes: {
      type: "array",
      items: {
        type: "object",
        properties: { id: { type: "integer" }, ...Object.fromEntries(Object.keys(FIELDS).map((k) => [k, ANSWER])) },
        required: ["id", ...Object.keys(FIELDS)],
      },
    },
  },
  required: ["dishes"],
};

export function dietPrompt(place: Place, names: string[]): string {
  return `Restaurant: ${place.name}${place.type ? ` (${place.type})` : ""}

For each dish below, as a restaurant of this kind normally makes it, answer for every diet:
"yes" when the dish normally fits the diet,
"no" when it normally contains something the diet rules out,
"unsure" when it depends on the kitchen, or you don't know the dish.

Be strict with "yes". Broth, sauce, gravy, dressing, marinade, dough, batter and frying fat all count: fish sauce, oyster sauce, meat stock, lard, butter, egg wash, wheat in soy sauce. If a common version of the dish has the ingredient, don't answer "yes".

vegetarian: no meat, poultry, fish or seafood.
vegan: vegetarian, and no dairy, eggs or honey.
pescatarian: no meat or poultry. Fish and seafood are fine.
halal: no pork and no alcohol. For any other meat or poultry answer "unsure", because it depends on where the kitchen buys it.
gluten_free: no wheat, barley or rye, including noodles, batter and soy sauce.
dairy_free: no milk, butter, cream, cheese, yogurt or ghee.
nut_free: no peanuts or tree nuts.
pork_free: no pork, bacon, ham or lard.

${names.map((name, i) => `${i + 1}. ${name}`).join("\n")}`;
}

/** The model's answers by dish number. Anything it didn't answer in the three allowed words is dropped. */
export function parseDiets(raw: unknown, count: number): Map<number, Fits> {
  const out = new Map<number, Fits>();
  const rows = asObject(raw)?.dishes;
  for (const row of Array.isArray(rows) ? rows : []) {
    const i = Number(row?.id) - 1;
    if (!Number.isInteger(i) || i < 0 || i >= count) continue;
    const fits: Fits = {};
    for (const [field, diet] of Object.entries(FIELDS)) {
      if (row[field] === "yes") fits[diet] = "y";
      else if (row[field] === "no") fits[diet] = "n";
    }
    out.set(i, fits);
  }
  return out;
}

/** The name wins wherever it has something to say. The model fills in the rest. */
export function settle(name: string, model: Fits | undefined): Fits {
  const named = fromName(name);
  const out: Fits = { ...model, ...named };
  // A diet can't pass while a stricter one it contains fails, or the other way round.
  if (out.vegetarian === "n" && named.vegan !== "y") out.vegan = "n";
  if (out.pescatarian === "n" && named.vegetarian !== "y") out.vegetarian = out.vegan = "n";
  if (out.pork === "n") out.halal = "n";
  if (out.dairy === "n" && named.vegan !== "y") out.vegan = "n";
  if (out.vegan === "y") {
    out.vegetarian ??= "y";
    out.dairy ??= "y";
  }
  if (out.vegetarian === "y") {
    out.pescatarian ??= "y";
    out.pork ??= "y";
  }
  // Halal meat is about the supplier. Neither a name nor a recipe can say yes to it.
  if (out.pescatarian === "n" && named.halal !== "y" && out.halal === "y") delete out.halal;
  return out;
}

/** How many reviews call the place halal. Two or more and its meat dishes read as halal, in reviewers' words. */
export function halalSaid(reviews: Review[]): number {
  return reviews.filter((r) => (/\bhalal\b/i.test(r.text) && !/\b(not|isn't|aren't|non)[- ]halal\b/i.test(r.text)) || /halal/i.test(String(r.details?.dietary_restrictions ?? ""))).length;
}

/**
 * Notes on every dish which diets it fits. One question to the model for the whole list. If the model
 * can't be asked, the names alone still rule dishes out, and `false` comes back so the page can say so.
 */
export async function noteDiets(ask: Ask, place: Place, dishes: Dish[], reviews: Review[]): Promise<boolean> {
  // A dish noted in an earlier count keeps its notes. How it's made hasn't changed.
  const fresh = dishes.filter((d) => !d.fits);
  let answers = new Map<number, Fits>();
  let asked = true;
  if (fresh.length) {
    asked = false;
    try {
      const raw = await ask(
        "You know how restaurant dishes are usually made, and you are careful about what people can't eat. You answer with compact JSON only: no line breaks, no indentation.",
        dietPrompt(place, fresh.map((d) => d.name)), DIET_SCHEMA, 1800,
      );
      answers = parseDiets(raw, fresh.length);
      asked = answers.size >= Math.ceil(fresh.length / 2);
    } catch {
      // names only
    }
  }
  fresh.forEach((d, i) => (d.fits = settle(d.name, answers.get(i))));
  if (halalSaid(reviews) >= 2) {
    for (const d of dishes) if (d.fits && d.fits.halal === undefined && d.fits.pork !== "n") d.fits.halal = "y";
  }
  return asked;
}

// ---------- What reviewers say about eating there on a diet

const SAID: [Diet, RegExp][] = [
  ["vegetarian", /\bvegetarians?\b|\bveggie (options?|dishes|friendly)\b/i],
  ["vegan", /\bvegans?\b|\bplant[- ]based\b/i],
  ["pescatarian", /\bpescatarians?\b/i],
  ["halal", /\bhalal\b/i],
  ["gluten", /\bgluten\b|\bcoeliac\b|\bceliac\b/i],
  ["dairy", /\bdairy[- ]free\b|\blactose\b|\bnon[- ]dairy\b/i],
  ["nuts", /\bnut allerg|\bnut[- ]free\b|\bpeanut allerg/i],
  ["pork", /\bno pork\b|\bpork[- ]free\b|\bdon't eat pork\b/i],
];

export type Said = Partial<Record<Diet, { n: number; quotes: string[] }>>;

/**
 * For each diet, how many reviews bring it up, and the sentence where the first couple do.
 * Google also asks reviewers about vegetarian options and dietary restrictions. Those answers count too.
 */
export function dietTalk(reviews: Review[]): Said {
  const out: Said = {};
  for (const [diet, word] of SAID) {
    let n = 0;
    const quotes: string[] = [];
    for (const r of reviews) {
      const veg = diet === "vegetarian" && typeof r.details?.vegetarian_options === "string" ? r.details.vegetarian_options.trim() : "";
      const other = typeof r.details?.dietary_restrictions === "string" && word.test(r.details.dietary_restrictions) ? r.details.dietary_restrictions.trim() : "";
      const hit = sentences(r.text).find((s) => word.test(s)) ?? (veg || other || null);
      if (!hit) continue;
      n++;
      if (quotes.length < 2 && hit.length >= 20 && hit.length <= 220) quotes.push(hit);
    }
    if (n) out[diet] = { n, quotes };
  }
  return out;
}
