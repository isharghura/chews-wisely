import assert from "node:assert/strict";
import { test } from "node:test";
import { buildDishes, extraOf, specific, verdict } from "./rank.ts";
import { dishKey, findQuote, latinShare, mentions, sentenceCase, sized } from "./text.ts";
import type { Group, Review, Tagged } from "./types.ts";

const NOW = Date.parse("2026-12-01");
const review = (text: string, extra: Partial<Review> = {}): Review => ({
  id: text.slice(0, 12), rating: 5, text, date: "2026-10-01", author: "Sam", link: null, images: [], likes: 0, ...extra,
});
const tag = (review: number, name: string, feel: Tagged["feel"] = "love", quote = "", course: Tagged["course"] = "main"): Tagged => ({ review, name, feel, quote, course });

test("names that differ by article, plural or accent share a key", () => {
  assert.equal(dishKey("The Birria Tacos"), dishKey("birria taco"));
  assert.equal(dishKey("Mac & Cheese"), dishKey("mac and cheese"));
  assert.equal(dishKey("crème brûlée"), dishKey("Creme Brulee"));
  assert.notEqual(dishKey("birria tacos"), dishKey("birria ramen"));
  assert.equal(dishKey("hummus"), "hummus");
  assert.equal(dishKey("tonkotsu ramen with extra chashu"), dishKey("tonkotsu ramen"));
});

test("a quote is only used when the reviewer really wrote it", () => {
  const text = "We waited a while. The birria tacos were crisp and the consomme was rich. Service was fine.";
  assert.equal(findQuote(text, "the birria tacos were crisp", "birria tacos"), "The birria tacos were crisp and the consomme was rich.");
  // A short pointer is enough: the whole sentence comes back.
  assert.equal(findQuote(text, "consomme was rich", "birria tacos"), "The birria tacos were crisp and the consomme was rich.");
  // Reworded by the model: fall back to the sentence that names the dish.
  assert.equal(findQuote(text, "these tacos are incredible and crispy", "birria tacos"), "The birria tacos were crisp and the consomme was rich.");
  // Nothing in the review about it at all.
  assert.equal(findQuote(text, "the flan was silky", "flan"), null);
});

test("each review counts once per dish, however many spellings it uses", () => {
  const reviews = [review("Birria tacos are great. Get the birria taco."), review("The birria tacos were good."), review("Loved the flan.")];
  const tagged = [tag(0, "birria tacos"), tag(0, "birria taco"), tag(1, "the birria tacos", "like"), tag(2, "flan", "love", "", "dessert")];
  const { dishes } = buildDishes(reviews, tagged, [], [], NOW);
  assert.equal(dishes[0].name, "Birria tacos");
  assert.equal(dishes[0].fans, 2);
  assert.equal(dishes[0].raves, 1);
  assert.equal(dishes[0].mentions, 2);
  assert.equal(dishes[1].name, "Flan");
});

test("praise for a whole family is kept beside its leading dish, and never counted twice", () => {
  const reviews = [0, 1, 2, 3, 4, 5].map((i) => review(`Review ${i}: the tacos here, and the al pastor tacos.`));
  const tagged = [
    tag(0, "tacos"), tag(1, "tacos"), tag(2, "tacos", "bad"),
    tag(3, "al pastor taco"), tag(4, "pastor tacos"),
    // This reviewer praises both the tacos and the al pastor: one fan, not two.
    tag(5, "al pastor tacos"), tag(5, "tacos"),
  ];
  const groups: Group[] = [{ name: "Al pastor tacos", keys: [dishKey("al pastor taco"), dishKey("pastor tacos")], course: "main" }];
  const heads = [{ name: "tacos", keys: ["taco"], into: dishKey("al pastor taco") }];
  const { dishes } = buildDishes(reviews, tagged, groups, [], NOW, heads);
  assert.deepEqual(dishes.map((d) => d.name), ["Al pastor tacos"]);
  assert.equal(dishes[0].fans, 3);
  assert.deepEqual(dishes[0].general, { name: "tacos", fans: 2 });
});

test("names that say nothing are not dishes", () => {
  for (const name of ["customer service", "vegetarian options", "drink", "platter", "food", "halal food"]) assert.equal(specific(name), false, name);
  for (const name of ["seafood platter", "mixed plate", "garlic sauce", "hummus", "house special ramen"]) assert.equal(specific(name), true, name);
});

test("sizes and counts are not part of a dish's name", () => {
  assert.equal(dishKey("small fries"), dishKey("fries"));
  assert.equal(dishKey("Half a Dozen Falafels"), "falafel");
  assert.equal(dishKey("chicken shawarma platter"), dishKey("Chicken Shawarma Plate"));
  assert.equal(dishKey("a side of rice"), "rice");
});

test("a dish people warn against goes to the skip list, with the complaints as quotes", () => {
  const reviews = [review("The calamari was rubbery."), review("Calamari was greasy and cold."), review("Calamari was fine I guess."), review("The ribs were perfect.")];
  const tagged = [
    tag(0, "calamari", "bad", "The calamari was rubbery", "starter"),
    tag(1, "calamari", "bad", "Calamari was greasy and cold", "starter"),
    tag(2, "calamari", "like", "Calamari was fine I guess", "starter"),
    tag(3, "ribs", "love", "The ribs were perfect"),
  ];
  const { dishes, skip } = buildDishes(reviews, tagged, [], [], NOW);
  assert.deepEqual(dishes.map((d) => d.name), ["Ribs"]);
  assert.equal(skip[0].name, "Calamari");
  assert.equal(skip[0].complaints, 2);
  assert.ok(skip[0].quotes.every((q) => q.feel === "bad"));
});

test("recent praise outweighs old praise", () => {
  const reviews = [review("Old burger rave.", { date: "2019-01-01" }), review("Old burger rave 2.", { date: "2019-02-01" }), review("New ramen rave."), review("New ramen rave 2.")];
  const tagged = [tag(0, "burger"), tag(1, "burger"), tag(2, "ramen"), tag(3, "ramen")];
  const { dishes } = buildDishes(reviews, tagged, [], [], NOW);
  assert.equal(dishes[0].name, "Ramen");
});

test("Google's own mention counts attach to the matching dish", () => {
  const reviews = [review("Birria tacos!"), review("Flan!")];
  const { dishes } = buildDishes(reviews, [tag(0, "birria tacos"), tag(1, "flan")], [], [{ keyword: "birria", mentions: 312 }, { keyword: "parking", mentions: 40 }], NOW);
  assert.deepEqual(dishes.find((d) => d.name === "Birria tacos")?.google, { keyword: "birria", mentions: 312 });
  assert.equal(dishes.find((d) => d.name === "Flan")?.google, null);
});

test("photos come from fans, single-dish reviews first, and are never shown under two dishes", () => {
  const reviews = [
    review("Tacos and flan and soup.", { images: ["https://lh3.googleusercontent.com/a=w100-h100"] }),
    review("Just the tacos.", { images: ["https://lh3.googleusercontent.com/b=w100-h100"] }),
  ];
  const tagged = [tag(0, "tacos"), tag(0, "flan"), tag(0, "soup"), tag(1, "tacos")];
  const { dishes } = buildDishes(reviews, tagged, [], [], NOW);
  const tacos = dishes.find((d) => d.name === "Tacos")!;
  assert.equal(tacos.photos[0].url, sized("https://lh3.googleusercontent.com/b", 900));
  const all = dishes.flatMap((d) => d.photos.map((p) => p.url));
  assert.equal(new Set(all).size, all.length);
});

test("verdict: clear winner, close call, or too little to say", () => {
  const dish = (fans: number, score: number) => ({ fans, score }) as never;
  assert.equal(verdict([]), "thin");
  assert.equal(verdict([dish(2, 2)]), "thin");
  assert.equal(verdict([dish(10, 9), dish(4, 3)]), "clear");
  assert.equal(verdict([dish(10, 9), dish(9, 8)]), "close");
});

test("verdict weighs the pick against other dishes, not against the sides", () => {
  const dish = (fans: number, score: number, extra?: string) => ({ fans, score, extra }) as never;
  // The fries are close behind, but nothing else on the menu is.
  assert.equal(verdict([dish(10, 9), dish(4, 3), dish(9, 8, "side")]), "clear");
  // No real dish to pick: then it is weighed against whatever comes next.
  assert.equal(verdict([dish(10, 9, "general"), dish(9, 8)]), "close");
});

test("a name that isn't an answer: the whole kitchen, a sauce, a drink, a side", () => {
  const sushi = { name: "Hoshi & Sushi Asian Cuisine", type: "Sushi restaurant" };
  const diner = { name: "Elgin Street Diner", type: "Diner" };
  const is = (name: string, course: string, place: { name: string; type: string } | null = diner) => extraOf({ name, course: course as never }, place);
  // What the place is, or is called, tells you nothing as a pick.
  assert.equal(is("Sushi", "main", sushi), "general");
  assert.equal(is("Hoshi dragon", "main", sushi), null, "a house special carries the name, and is still a dish");
  assert.equal(is("Shawarma", "main", { name: "Shawarma Palace", type: "Lebanese restaurant" }), "general");
  // A bare ingredient is not a dish anywhere.
  assert.equal(is("Shrimp", "main"), "general");
  assert.equal(is("Butter chicken", "main"), null);
  assert.equal(is("Garlic sauce", "other"), "sauce");
  assert.equal(is("Oreo milkshake", "drink"), "drink");
  assert.equal(is("Thai iced tea", "other"), "drink", "the name says drink even when nobody tagged it as one");
  assert.equal(is("Coffee cake", "dessert"), null);
  // Where drinks are the point, one can be the pick. But "coffee" at a coffee shop is still the whole kitchen.
  assert.equal(is("Flat white latte", "drink", { name: "Bridgehead", type: "Coffee shop" }), null);
  assert.equal(is("Coffee", "drink", { name: "Bridgehead", type: "Coffee shop" }), "general");
  assert.equal(is("Sake", "drink", { name: "Umi", type: "Sushi bar" }), "drink", "a sushi bar is not a bar");
  assert.equal(is("Fries", "side"), "side");
  assert.equal(is("Poutine", "main"), null);
});

test("the pick is a dish you can order, and what stepped aside is still counted", () => {
  const sushi = { name: "Hoshi & Sushi Asian Cuisine", type: "Sushi restaurant" };
  const reviews = Array.from({ length: 9 }, () => review("x"));
  const tagged = [
    ...[0, 1, 2, 3, 4, 5].map((i) => tag(i, "sushi")),
    ...[0, 1, 2].map((i) => tag(i, "geisha roll")),
    ...[3, 4].map((i) => tag(i, "crispy tuna")),
    ...[5, 6, 7, 8].map((i) => tag(i, "garlic sauce")),
  ];
  const { dishes } = buildDishes(reviews, tagged, [], [], NOW, [], sushi);
  assert.deepEqual(dishes.map((d) => [d.name, d.extra ?? null]), [["Geisha roll", null], ["Crispy tuna", null], ["Sushi", "general"], ["Garlic sauce", "sauce"]]);
  assert.equal(dishes.find((d) => d.name === "Sushi")!.fans, 6);

  // With nobody much behind any one dish, the order is left alone: a thin pick is worse than a vague one.
  const thin = buildDishes(reviews, [...[0, 1, 2, 3].map((i) => tag(i, "sushi")), tag(4, "geisha roll"), tag(5, "geisha roll")], [], [], NOW, [], sushi);
  assert.deepEqual(thin.dishes.map((d) => d.name), ["Sushi", "Geisha roll"]);
  assert.equal(thin.dishes[0].extra, "general");
});

test("a long ramble is cut around the part about the dish", () => {
  const text = "we came on a tuesday and sat outside and the server was nice and brought water quickly and then " +
    "we ordered a bunch of things to share between the four of us including the brisket which was smoky and so tender it fell apart and " +
    "also some sides which were fine and then we had dessert which took a while to come out but it was worth the wait in the end";
  const q = findQuote(text, "the brisket which was smoky", "brisket")!;
  assert.ok(q.length <= 224, String(q.length));
  assert.ok(q.includes("the brisket which was smoky and so tender"));
  assert.ok(q.startsWith("…") && q.endsWith("…"));
});

test("names are shown menu-style", () => {
  assert.equal(sentenceCase("Tonkotsu Ramen"), "Tonkotsu ramen");
  assert.equal(sentenceCase("birria tacos"), "Birria tacos");
  assert.equal(sentenceCase("BBQ Ribs"), "BBQ ribs");
  assert.equal(sentenceCase("Mac & Cheese"), "Mac & cheese");
  assert.equal(sentenceCase("TONKOTSU RAMEN"), "Tonkotsu ramen");
  assert.equal(sentenceCase("pollo a la brasa"), "Pollo a la brasa");
});

test("Google's count goes to one dish, not every dish that shares the word", () => {
  const reviews = [0, 1, 2].map((i) => review(`Review ${i}.`));
  const tagged = [tag(0, "tonkotsu ramen"), tag(1, "tonkotsu ramen"), tag(2, "black garlic tonkotsu")];
  const { dishes } = buildDishes(reviews, tagged, [], [{ keyword: "tonkotsu", mentions: 380 }], NOW);
  assert.equal(dishes.find((d) => d.name === "Tonkotsu ramen")?.google?.mentions, 380);
  assert.equal(dishes.find((d) => d.name === "Black garlic tonkotsu")?.google, null);
});

test("single passing mentions drop off once several dishes have real backing", () => {
  const reviews = [0, 1, 2, 3, 4, 5, 6].map((i) => review(`Review ${i}.`));
  const tagged = [tag(0, "ribs"), tag(1, "ribs"), tag(2, "wings"), tag(3, "wings"), tag(4, "pie"), tag(5, "pie"), tag(6, "pickles")];
  assert.deepEqual(buildDishes(reviews, tagged, [], [], NOW).dishes.map((d) => d.name).sort(), ["Pie", "Ribs", "Wings"]);
  // With little to go on, everything stays.
  assert.equal(buildDishes(reviews, [tag(0, "ribs"), tag(6, "pickles")], [], [], NOW).dishes.length, 2);
});

test("praise words are not part of a name, and readable quotes lead", () => {
  assert.equal(dishKey("great ramen"), "ramen");
  assert.equal(dishKey("Best Poutine"), "poutine");
  assert.equal(sentenceCase("blt"), "BLT");
  assert.equal(sentenceCase("bbq pork bun"), "BBQ pork bun");
  assert.ok(latinShare("The ramen was rich.") > 0.99);
  assert.ok(latinShare("ラーメンは美味しかったです ramen") < 0.7);
  const reviews = [review("ラーメンは日本のものには少し劣りますが、tonkotsu ramen 美味しかったです。"), review("The tonkotsu ramen is rich and worth the wait.")];
  const { dishes } = buildDishes(reviews, [tag(0, "tonkotsu ramen"), tag(1, "tonkotsu ramen", "love", "tonkotsu ramen is rich")], [], [], NOW);
  assert.equal(dishes[0].quotes[0].text, "The tonkotsu ramen is rich and worth the wait.");
  // The name shown drops the praise too.
  const named = buildDishes([review("Great ramen."), review("Great ramen again.")], [tag(0, "great ramen"), tag(1, "great ramen")], [], [], NOW);
  assert.equal(named.dishes[0].name, "Ramen");
});

test("veg, veggie, vegetarian and vegetable are one dish, and vegan is another", () => {
  for (const name of ["Veg Thali", "veggie thali", "the vegetarian thali", "vegetable thalis"]) assert.equal(dishKey(name), dishKey("veg thali"), name);
  assert.notEqual(dishKey("vegan thali"), dishKey("veg thali"));
  assert.equal(dishKey("grilled veggies"), dishKey("grilled vegetables"));
  // Counted together, under the spelling most reviewers used.
  const reviews = [0, 1, 2, 3, 4, 5].map((i) => review(`Review ${i}: the veg thali, or vegetarian thali, was lovely.`));
  const tagged = [tag(0, "veg thali"), tag(1, "veg thali"), tag(2, "Veg Thali"), tag(3, "veg thali"), tag(4, "vegetarian thali"), tag(5, "vegetarian thali")];
  const { dishes } = buildDishes(reviews, tagged, [], [], NOW);
  assert.deepEqual(dishes.map((d) => [d.name, d.fans]), [["Veg thali", 6]]);
  // Vegetables with nothing else said are still an ingredient, not a pick.
  assert.equal(extraOf({ name: "veggies", course: "side" }), "general");
  assert.equal(extraOf({ name: "vegetables", course: "main" }), "general");
});

test("plurals that add es are the same dish", () => {
  assert.equal(dishKey("club sandwiches"), dishKey("club sandwich"));
  assert.equal(dishKey("bento boxes"), dishKey("bento box"));
  assert.equal(dishKey("potato knishes"), dishKey("potato knish"));
  assert.equal(dishKey("peaches and cream"), dishKey("peach and cream"));
  // These only ever added an s.
  assert.equal(dishKey("quiches"), dishKey("quiche"));
  assert.equal(dishKey("ceviches"), dishKey("ceviche"));
  assert.equal(dishKey("cakes"), dishKey("cake"));
  // A word that ends in i takes an s like any other.
  for (const [many, one] of [["thalis", "thali"], ["rotis", "roti"], ["mango lassis", "mango lassi"], ["aloo tikkis", "aloo tikki"]]) assert.equal(dishKey(many), dishKey(one), many);
  assert.equal(dishKey("hummus"), "hummus");
});

test("a verdict comes with the sentence that says what it is about", () => {
  // "It" is the dish named just before.
  const thali = "Went for dinner with my wife. She taught us a bunch of things and we ordered the Thali plate each. It was DELICIOUS.";
  assert.equal(findQuote(thali, "It was DELICIOUS", "thali plate"), "She taught us a bunch of things and we ordered the Thali plate each. It was DELICIOUS.");
  // The model pointed at the sentence before the one that matters.
  const diner = "We had a wonderful time at the diner! The big breakfast and pancakes that we had were great! Our server was funny.";
  assert.equal(findQuote(diner, "had a wonderful time", "big breakfast"), "We had a wonderful time at the diner! The big breakfast and pancakes that we had were great!");
  // The sentence already names the dish: nothing is added.
  assert.equal(findQuote(diner, "pancakes that we had were great", "pancakes"), "The big breakfast and pancakes that we had were great!");
  // The name isn't next to it: the phrase stands as it is, and it isn't said to name the dish.
  const far = "I decided to get a sandwich. The place was busy. I have never had better shawarma in my life.";
  assert.equal(findQuote(far, "never had better shawarma", "sandwich"), "I have never had better shawarma in my life.");
  assert.equal(mentions("I have never had better shawarma in my life.", "sandwich"), false);
});

test("when the two sentences run long, the cut keeps the name in", () => {
  const text = "It was a rainy tuesday and we had walked a long way through the market before we found the place and then " +
    "we ordered the tantan ramen and the shoyu ramen along with the Zangi as a starter and some pops for the boys. " +
    "Everything was top-notch, the taste, the service, and the quality were all excellent, and the staff were friendly and attentive throughout our whole long meal.";
  const q = findQuote(text, "Everything was top-notch", "zangi")!;
  assert.ok(q.length <= 224, String(q.length));
  assert.ok(q.includes("the Zangi as a starter") && q.includes("Everything was top-notch"), q);
});

test("a name is found whether it is written as one word or two, and whatever the plural", () => {
  assert.equal(mentions("We ordered crabcakes for the appetizer.", "crab cakes"), true);
  assert.equal(mentions("Lastly, I ordered the 'god father' which the waiter recommended.", "Godfather"), true);
  assert.equal(mentions("The shawarma platters are huge.", "shawarma plate"), true);
  assert.equal(mentions("Delicious food, tiny sandwiches.", "sandwich"), true);
  assert.equal(mentions("My wife enjoyed a vegetarian thali.", "veg thali"), true);
  assert.equal(mentions("The service was quick.", "crab cakes"), false);
  // Reworded by the model, and the reviewer wrote it as one word.
  assert.equal(findQuote("The service was quick. We ordered crabcakes for the appetizer.", "loved the crab cakes so much", "crab cakes"), "We ordered crabcakes for the appetizer.");
});

test("quotes that name the dish come before the ones that don't", () => {
  const reviews = [
    review("Everything we tried was wonderful and we will be back.", { author: "A" }),
    review("The zangi is crisp and juicy.", { author: "B" }),
    review("Go for lunch. The zangi was fine.", { author: "C" }),
  ];
  const tagged = [tag(0, "zangi", "love", "Everything we tried was wonderful"), tag(1, "zangi", "love", "zangi is crisp"), tag(2, "zangi", "like", "zangi was fine")];
  const { dishes } = buildDishes(reviews, tagged, [], [], NOW);
  // The rave that never says "zangi" still shows, but last, behind even the lukewarm one that does.
  assert.deepEqual(dishes[0].quotes.map((q) => q.author), ["B", "C", "A"]);
  assert.equal(dishes[0].fans, 3);
});
