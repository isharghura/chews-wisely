import assert from "node:assert/strict";
import { test } from "node:test";
import { dietPrompt, dietTalk, fromName, halalSaid, noteDiets, parseDiets, settle } from "./diet.ts";
import type { Dish, Place, Review } from "./types.ts";

const place = { name: "Test Kitchen", type: "Ramen restaurant" } as Place;
const dish = (name: string) => ({ name }) as Dish;
const review = (text: string, details: Record<string, string> = {}) => ({ id: text, rating: 5, text, date: "2026-12-01", author: "A", link: "", images: [], likes: 0, details }) as unknown as Review;

test("a dish's name rules it out", () => {
  assert.deepEqual(fromName("Chicken shawarma plate"), { vegetarian: "n", vegan: "n", pescatarian: "n" });
  assert.deepEqual(fromName("Tonkotsu black ramen"), { vegetarian: "n", vegan: "n", pescatarian: "n", pork: "n", halal: "n", gluten: "n" });
  // Fish is fine for a pescatarian.
  assert.deepEqual(fromName("Grilled salmon"), { vegetarian: "n", vegan: "n" });
  assert.deepEqual(fromName("Poutine"), { vegan: "n", dairy: "n" });
  assert.deepEqual(fromName("Pad Thai"), { nuts: "n" });
  assert.deepEqual(fromName("Beer battered fish and chips"), { vegetarian: "n", vegan: "n", halal: "n", gluten: "n" });
  // Nothing to go on is nothing said.
  assert.deepEqual(fromName("House special"), {});
});

test("words that look like an ingredient but aren't", () => {
  assert.equal(fromName("Peanut butter cookie").dairy, undefined);
  assert.equal(fromName("Coconut milk curry").dairy, undefined);
  assert.equal(fromName("Goat cheese salad").vegetarian, undefined);
  assert.equal(fromName("Goat cheese salad").dairy, "n");
  assert.equal(fromName("Glazed donuts").nuts, undefined);
  assert.equal(fromName("Eggplant parm").vegan, undefined);
  assert.equal(fromName("Lettuce wrap").gluten, undefined);
  assert.equal(fromName("Hamachi").pork, undefined);
});

test("the menu's own word is taken, and plants shaped like meat are left open", () => {
  const vegan = fromName("Vegan chicken burger");
  assert.equal(vegan.vegan, "y");
  assert.equal(vegan.vegetarian, "y");
  assert.equal(vegan.dairy, "y");
  assert.equal(vegan.gluten, "n", "it still comes in a bun");
  assert.deepEqual(fromName("Veg thali"), { vegetarian: "y", pescatarian: "y", pork: "y" });
  assert.equal(fromName("Gluten-free pizza").gluten, "y");
  assert.equal(fromName("Cauliflower wings").vegetarian, undefined);
  assert.equal(fromName("Mushroom shawarma").vegetarian, undefined);
  assert.equal(fromName("Chicken wings").vegetarian, "n");
});

test("the model fills in what the name doesn't say, and never overrules a no", () => {
  // The model knows gyoza usually has pork.
  assert.deepEqual(settle("Gyoza dumplings", { vegetarian: "n", pork: "n", halal: "y", dairy: "y", nuts: "y" }), {
    vegetarian: "n", vegan: "n", pork: "n", halal: "n", dairy: "y", nuts: "y", gluten: "n",
  });
  // A wrong yes from the model loses to the name.
  assert.equal(settle("Chicken wings", { vegetarian: "y", vegan: "y" }).vegetarian, "n");
  assert.equal(settle("Chicken wings", { vegetarian: "y", vegan: "y" }).vegan, "n");
  // Vegan means vegetarian and dairy-free too.
  assert.deepEqual(settle("Falafel", { vegan: "y" }), { vegan: "y", vegetarian: "y", dairy: "y", pescatarian: "y", pork: "y" });
  // No recipe can say a kitchen's meat is halal.
  assert.equal(settle("Lamb chops", { halal: "y" }).halal, undefined);
  assert.equal(settle("Butter chicken", { halal: "y", pescatarian: "n" }).halal, undefined);
  assert.equal(settle("Lentil soup", { halal: "y", vegetarian: "y" }).halal, "y");
});

test("the model's answers are read by dish number", () => {
  const got = parseDiets({ dishes: [
    { id: 1, vegetarian: "no", vegan: "no", pescatarian: "no", halal: "unsure", gluten_free: "no", dairy_free: "yes", nut_free: "yes", pork_free: "no" },
    { id: 2, vegetarian: "yes", vegan: "maybe" },
    { id: 9, vegetarian: "yes" },
  ] }, 2);
  assert.deepEqual(got.get(0), { vegetarian: "n", vegan: "n", pescatarian: "n", gluten: "n", dairy: "y", nuts: "y", pork: "n" });
  assert.deepEqual(got.get(1), { vegetarian: "y" });
  assert.equal(got.size, 2);
  assert.match(dietPrompt(place, ["Miso black", "Zangi"]), /1\. Miso black\n2\. Zangi$/);
});

test("every dish gets its notes, with or without the model", async () => {
  const dishes = [dish("Miso black"), dish("Chicken karaage")];
  const ask = async () => ({ dishes: [
    { id: 1, vegetarian: "no", vegan: "no", pescatarian: "no", halal: "no", gluten_free: "no", dairy_free: "yes", nut_free: "yes", pork_free: "no" },
    { id: 2, vegetarian: "no", vegan: "no", pescatarian: "no", halal: "unsure", gluten_free: "no", dairy_free: "yes", nut_free: "yes", pork_free: "yes" },
  ] });
  assert.equal(await noteDiets(ask, place, dishes, []), true);
  assert.equal(dishes[0].fits?.pork, "n");
  assert.equal(dishes[1].fits?.halal, undefined);
  assert.equal(dishes[1].fits?.pork, "y");

  // The model is out: names only, and the caller is told.
  const again = [dish("Miso black"), dish("Chicken karaage")];
  assert.equal(await noteDiets(async () => { throw new Error("out"); }, place, again, []), false);
  assert.deepEqual(again[0].fits, {});
  assert.equal(again[1].fits?.vegetarian, "n");
});

test("a place reviewers call halal has halal meat, in their words", async () => {
  const reviews = [review("Best halal shawarma in town."), review("Great.", { dietary_restrictions: "Halal food" }), review("Not halal as far as I know.")];
  assert.equal(halalSaid(reviews), 2);
  const dishes = [dish("Chicken shawarma plate"), dish("Bacon poutine")];
  await noteDiets(async () => ({ dishes: [] }), place, dishes, reviews);
  assert.equal(dishes[0].fits?.halal, "y");
  assert.equal(dishes[1].fits?.halal, "n");
});

test("what reviewers say about eating there on a diet", () => {
  const talk = dietTalk([
    review("Came with a vegetarian friend. They had two vegetarian options and both were good."),
    review("Only one version of the ramen is vegetarian, which was a shame."),
    review("Gluten free available."),
    review("Loved it.", { vegetarian_options: "Yes", dietary_restrictions: "Halal food" }),
  ]);
  assert.equal(talk.vegetarian?.n, 3, "a ticked answer counts, even when it's too short to quote");
  assert.equal(talk.halal?.n, 1);
  assert.equal(talk.vegetarian?.quotes.length, 2);
  assert.match(talk.vegetarian!.quotes[1], /Only one version/);
  assert.equal(talk.gluten?.n, 1);
  assert.equal(talk.vegan, undefined);
});
