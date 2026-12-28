// Which diets a dish fits.
//
// Two sources. The dish's own name, read by plain code, can rule a dish out ("chicken" isn't vegetarian)
// or take the menu's word for it ("vegan burger"). Then one small question to the model about how each
// dish is normally made, which is how "tonkotsu" becomes pork. Code has the last word on a "no".
//
// Nothing here knows what the kitchen does. The page says so every time a diet is on.

import { asObject, outForToday, type Ask } from "./tag.ts";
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
// Meat the name doesn't mention: ham under eggs benedict, bacon in a club or a cobb, beef stock in
// French onion soup. A plant or fish word in the name ("mushroom benedict", "salmon benedict") means
// it's some other version, and then the name settles nothing.
const HIDDEN_MEAT = any("benedict|benny|club sandwich|clubhouse|cobb|french onion");
const HIDDEN_PORK = any("benedict|benny|club sandwich|clubhouse|cobb");
const OTHER_VERSION = any("florentine|veggie|vegetarian|vegan|avocado|spinach|tomato");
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

  const fish = FISH.test(s);
  const usual = !PLANT.test(s) && !fish && !OTHER_VERSION.test(s);
  const meat = MEAT.test(s) || (MEAT_SHAPE.test(s) && !PLANT.test(s)) || (HIDDEN_MEAT.test(s) && usual);
  const pork = PORK.test(s) || (HIDDEN_PORK.test(s) && usual);
  const no = (diet: Diet, when: boolean) => {
    if (when && out[diet] !== "y") out[diet] = "n";
  };
  no("vegetarian", meat || fish);
  no("vegan", meat || fish || DAIRY.test(s) || EGG.test(s) || HONEY.test(s));
  no("pescatarian", meat);
  no("pork", pork);
  no("halal", pork || DRINK.test(s));
  no("dairy", DAIRY.test(s));
  no("gluten", GLUTEN.test(s));
  no("nuts", NUTS.test(s));
  return out;
}

// ---------- Asking the model how each dish is normally made

// The question is about what's in the dish, not which diets it fits. Asked "is it vegetarian?" the
// model called a chocolate milkshake a no. Asked "is there meat in it?" it gets that right, and the
// diets follow from the answers in code, so they can't contradict each other.
const FIELDS = ["meat", "fish", "pork", "alcohol", "dairy", "egg", "gluten", "nuts"] as const;
type Field = (typeof FIELDS)[number];
const ANSWER = { type: "string", enum: ["yes", "no", "unsure"] };
export const DIET_SCHEMA = {
  type: "object",
  properties: {
    dishes: {
      type: "array",
      items: {
        type: "object",
        properties: { id: { type: "integer" }, ...Object.fromEntries(FIELDS.map((k) => [k, ANSWER])) },
        required: ["id", ...FIELDS],
      },
    },
  },
  required: ["dishes"],
};

export function dietPrompt(place: Place, names: string[]): string {
  return `Restaurant: ${place.name}${place.type ? ` (${place.type})` : ""}

For each dish below, as a restaurant of this kind normally makes it, say whether it contains each of these:
"yes" when it normally does,
"no" when no common version of the dish does,
"unsure" when it depends on the kitchen, or you don't know the dish.

meat: any meat or poultry, including pork, and meat stock, gravy or fat. Not fish.
fish: fish or seafood, including fish sauce, oyster sauce, anchovy and dashi.
pork: pork, bacon, ham, lard or pork broth.
alcohol: wine, beer, sake, mirin or spirits, in the dish or its sauce.
dairy: milk, butter, cream, cheese, yogurt or ghee.
egg: egg, including egg noodles, mayonnaise and egg wash.
gluten: wheat, barley or rye, including noodles, bread, breading, batter, flour-thickened sauce and soy sauce.
nuts: peanuts or tree nuts, whole or ground into a sauce, paste or sweet.

Everything on the plate counts: broth, sauce, gravy, dressing, marinade, dough, batter and frying fat. People with allergies read this, so "no" has to be earned. A set meal, platter or combination plate comes with bread, yogurt and sweets its name doesn't mention. Curries, stews, sauces, desserts and baked things often hide cream, butter, flour or ground nuts. A name too loose to pin down, like "shrimp" or "salad", is "unsure" for whatever the name doesn't settle.

${names.map((name, i) => `${i + 1}. ${name}`).join("\n")}`;
}

/** From what's in a dish to which diets it fits. One "yes" rules a diet out. It takes a "no" to every ingredient that matters to rule it in. */
function fitsOf(has: Record<Field, boolean | undefined>): Fits {
  const out: Fits = {};
  // Pork is meat, and a dish with no meat has no pork, whatever the other answer says.
  if (has.pork === true) has.meat = true;
  else if (has.meat === false) has.pork = false;
  const judge = (diet: Diet, ...fields: Field[]) => {
    if (fields.some((f) => has[f] === true)) out[diet] = "n";
    else if (fields.every((f) => has[f] === false)) out[diet] = "y";
  };
  judge("vegetarian", "meat", "fish");
  judge("vegan", "meat", "fish", "dairy", "egg");
  judge("pescatarian", "meat");
  judge("pork", "pork");
  judge("gluten", "gluten");
  judge("dairy", "dairy");
  judge("nuts", "nuts");
  judge("halal", "pork", "alcohol", "meat");
  // Meat without pork or alcohol isn't a no for halal. It depends on the supplier, which nobody can read off a menu.
  if (out.halal === "n" && has.pork !== true && has.alcohol !== true) delete out.halal;
  return out;
}

/** The model's answers by dish number. Anything it didn't answer in the three allowed words is dropped. */
export function parseDiets(raw: unknown, count: number): Map<number, Fits> {
  const out = new Map<number, Fits>();
  const rows = asObject(raw)?.dishes;
  for (const row of Array.isArray(rows) ? rows : []) {
    const i = Number(row?.id) - 1;
    if (!Number.isInteger(i) || i < 0 || i >= count) continue;
    const has = {} as Record<Field, boolean | undefined>;
    for (const f of FIELDS) has[f] = row[f] === "yes" ? true : row[f] === "no" ? false : undefined;
    out.set(i, fitsOf(has));
  }
  return out;
}

// A name that says what kind of thing it is, not what's in it: "salad", "thali plate", "big breakfast".
// The model guessed at these and its guesses changed from one run to the next.
const KIND = any(
  "salads?|soups?|stews?|plates?|platters?|thalis?|combos?|combinations?|specials?|samplers?|feasts?|meals?|sets?|bento|box(es)?|trios?|breakfasts?|brunch|lunch|dinner|curry|curries|sandwich(es)?|wraps?|bowls?|noodles?|pasta|pizzas?|burgers?|tacos?|dumplings?|rolls?|desserts?|appetizers?|sides?|starters?|entrees?|mains?|dish(es)?|food|menu|tasting|buffet",
);
const FILLER = any("mixed|house|daily|big|small|large|regular|mini|maha|royal|deluxe|traditional|classic|signature|famous|fresh|hot|cold|family|style|half|full|chefs?|the|of|day|our|for|two|one|and|with|a|s");
const loose = (name: string) => {
  const words = fold(name).replace(/[^a-z\s]/g, " ").split(/\s+/).filter(Boolean);
  return words.length > 0 && words.every((w) => KIND.test(w) || FILLER.test(w)) && words.some((w) => KIND.test(w));
};

const SET_MEAL = /\b(thali|platter|combo|combination|plate|set|bento|sampler|feast|meal|tasting|buffet|special|brunch|breakfast|box|trio|for (two|2))\b/;

/** The name wins wherever it has something to say. The model fills in the rest. */
export function settle(name: string, model: Fits | undefined): Fits {
  const named = fromName(name);
  const out: Fits = { ...model, ...named };
  // Nuts get ground into too many sauces and sweets for "usually" to be worth much to someone
  // with an allergy. The model may rule a dish out for nuts, never in.
  if (out.nuts === "y" && named.nuts !== "y") delete out.nuts;
  // With nothing in the name to go on, the model may rule a dish out, never in.
  if (loose(name)) for (const d of DIETS) if (out[d] === "y" && named[d] !== "y") delete out[d];
  // A set meal is several dishes on one tray. Its name says nothing about the bread and sides.
  if (SET_MEAL.test(fold(name))) for (const d of ["gluten", "dairy"] as const) if (out[d] === "y" && named[d] !== "y") delete out[d];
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
    // Two goes. The model drops a request now and then, and names alone leave a lot unsaid.
    for (let attempt = 0; attempt < 2 && !asked; attempt++) {
      try {
        const raw = await ask(
          "You know how restaurant dishes are usually made, and you are careful about what people can't eat. You answer with compact JSON only: no line breaks, no indentation.",
          dietPrompt(place, fresh.map((d) => d.name)), DIET_SCHEMA, 6000, attempt,
        );
        answers = parseDiets(raw, fresh.length);
        asked = answers.size >= Math.ceil(fresh.length / 2);
      } catch (e) {
        // Out for the day: asking again won't help. Names only.
        if (outForToday(e)) break;
      }
    }
  }
  // Notes kept from an earlier count go past the name rules again, so a rule added since still applies.
  for (const d of dishes) if (d.fits) d.fits = settle(d.name, d.fits);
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
