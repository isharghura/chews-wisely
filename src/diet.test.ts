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
    vegetarian: "n", vegan: "n", pork: "n", halal: "n", dairy: "y", gluten: "n",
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

const NOTHING = { meat: "no", fish: "no", pork: "no", alcohol: "no", dairy: "no", egg: "no", gluten: "no", nuts: "no" };

test("the model says what's in a dish, and the diets follow", () => {
  const got = parseDiets({ dishes: [
    // Tonkotsu ramen
    { ...NOTHING, id: 1, meat: "yes", pork: "yes", egg: "yes", gluten: "yes" },
    // A chocolate milkshake has dairy in it, which doesn't stop it being vegetarian.
    { ...NOTHING, id: 2, dairy: "yes" },
    // Lamb: no pork, no alcohol, and still nobody can say it's halal.
    { ...NOTHING, id: 3, meat: "yes" },
    // Half an answer settles only what it covers. An answer outside the three words counts as unsure.
    { id: 4, meat: "no", fish: "maybe", dairy: "unsure", gluten: "no" },
    { id: 9, meat: "no" },
  ] }, 4);
  assert.deepEqual(got.get(0), { vegetarian: "n", vegan: "n", pescatarian: "n", pork: "n", halal: "n", gluten: "n", dairy: "y", nuts: "y" });
  assert.deepEqual(got.get(1), { vegetarian: "y", vegan: "n", pescatarian: "y", pork: "y", halal: "y", gluten: "y", dairy: "n", nuts: "y" });
  assert.equal(got.get(2)?.halal, undefined);
  assert.equal(got.get(2)?.pork, "y");
  assert.deepEqual(got.get(3), { pescatarian: "y", pork: "y", gluten: "y" });
  assert.equal(got.size, 4, "a dish number that isn't on the list is dropped");
  assert.match(dietPrompt(place, ["Miso black", "Zangi"]), /1\. Miso black\n2\. Zangi$/);
});

test("meat the name doesn't mention", () => {
  // The model called eggs benedict vegetarian. It sits on ham.
  const benny = settle("Eggs benedict", { vegetarian: "y", pescatarian: "y", pork: "y", halal: "y" });
  assert.equal(benny.vegetarian, "n");
  assert.equal(benny.pork, "n");
  assert.equal(benny.halal, "n");
  assert.equal(fromName("Club sandwich").pork, "n");
  assert.equal(fromName("French onion soup").vegetarian, "n");
  assert.equal(fromName("French onion soup").pork, undefined);
  // Another version of the dish: the name settles nothing about meat.
  assert.equal(fromName("Smoked salmon benedict").pescatarian, undefined);
  assert.equal(fromName("Smoked salmon benedict").vegetarian, "n");
  assert.equal(fromName("Mushroom benedict").vegetarian, undefined);
  assert.equal(fromName("Eggs florentine benedict").pork, undefined);
});

test("a name that doesn't say what's in the dish can't be ruled in", () => {
  const guess = { vegetarian: "y", vegan: "y", pescatarian: "y", halal: "y", gluten: "y", dairy: "n", pork: "y" } as const;
  for (const name of ["Salad", "Thali plate", "Maha thali", "Mixed plate", "Big breakfast", "Soup of the day", "Dumplings"]) {
    const got = settle(name, guess);
    assert.equal(got.vegetarian, undefined, name);
    assert.equal(got.pork, undefined, name);
    assert.equal(got.dairy, "n", `${name}: a no still stands`);
  }
  // The name still counts for what it does say.
  assert.equal(settle("Veg thali", { gluten: "n" }).vegetarian, "y");
  assert.equal(settle("Pizza", guess).gluten, "n");
  // These say what they are.
  assert.equal(settle("Seaweed salad", guess).vegetarian, "y");
  assert.equal(settle("Fries", guess).vegan, "n", "the model said dairy, so not vegan");
  assert.equal(settle("Fries", guess).vegetarian, "y");
  assert.equal(settle("Lentil soup", guess).vegetarian, "y");
});

test("allergies get a higher bar than the model's word", () => {
  // Nuts hide in too much. The model can say a dish has them, never that it doesn't.
  assert.equal(settle("Butter chicken", { nuts: "y" }).nuts, undefined);
  assert.equal(settle("Payasam", { nuts: "n" }).nuts, "n");
  assert.equal(settle("Nut-free brownie", {}).nuts, "y", "the menu's own word still counts");
  // A set meal comes with bread and sides its name doesn't mention.
  const thali = settle("Chicken thali", { gluten: "y", dairy: "y", pork: "y" });
  assert.equal(thali.gluten, undefined);
  assert.equal(thali.dairy, undefined);
  assert.equal(thali.pork, "y");
  assert.equal(settle("Chicken shawarma plate", { gluten: "n", dairy: "y" }).gluten, "n", "a no still stands");
  assert.equal(settle("Grilled salmon", { gluten: "y" }).gluten, "y");
});

test("every dish gets its notes, with or without the model", async () => {
  const dishes = [dish("Miso black"), dish("Chicken karaage")];
  const ask = async () => ({ dishes: [
    { ...NOTHING, id: 1, meat: "yes", pork: "yes", gluten: "yes" },
    { ...NOTHING, id: 2, meat: "yes", gluten: "yes" },
  ] });
  assert.equal(await noteDiets(ask, place, dishes, []), true);
  assert.equal(dishes[0].fits?.pork, "n");
  assert.equal(dishes[1].fits?.halal, undefined);
  assert.equal(dishes[1].fits?.pork, "y");

  // A dropped request gets a second go.
  let goes = 0;
  const flaky = async () => {
    if (!goes++) throw new Error("busy");
    return { dishes: [{ ...NOTHING, id: 1, meat: "yes", pork: "yes" }, { ...NOTHING, id: 2, meat: "yes" }] };
  };
  assert.equal(await noteDiets(flaky, place, [dish("Miso black"), dish("Chicken karaage")], []), true);
  assert.equal(goes, 2);
  // The day's allowance is gone: no point asking twice.
  goes = 0;
  assert.equal(await noteDiets(async () => { goes++; throw new Error("you have used up your daily free allocation of 10,000 neurons"); }, place, [dish("Miso black")], []), false);
  assert.equal(goes, 1);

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
