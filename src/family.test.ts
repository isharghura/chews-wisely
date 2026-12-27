import assert from "node:assert/strict";
import { test } from "node:test";
import { families, type Name } from "./family.ts";

const names = (list: [string, number][]): Name[] => list.map(([shown, count]) => ({ key: shown, shown, count }));
const named = (f: ReturnType<typeof families>) => Object.fromEntries(f.groups.map((g) => [g.name, [...g.keys].sort()]));

test("shorter ways of saying one dish are counted with it, and the family name stands apart", () => {
  const f = families(
    names([
      ["shawarma", 21], ["chicken shawarma plate", 6], ["shawarma plate", 4], ["chicken plate", 4], ["chicken shawarma", 4],
      ["beef shawarma", 4], ["shawarma wrap", 2], ["chicken shawarma wrap", 1], ["beef", 2], ["hummus", 4],
    ]),
    [{ keyword: "chicken shawarma plate", mentions: 103 }],
  );
  const g = named(f);
  assert.deepEqual(g["Chicken shawarma plate"], ["chicken plate", "chicken shawarma plate", "shawarma plate"]);
  assert.deepEqual(g["Beef shawarma"], ["beef", "beef shawarma"]);
  assert.deepEqual(g["Shawarma wrap"], ["chicken shawarma wrap", "shawarma wrap"]);
  assert.deepEqual(g["Hummus"], ["hummus"]);
  // "shawarma" and "chicken shawarma" each sit inside several dishes: families, pointing at the biggest.
  assert.deepEqual(f.heads.map((h) => [h.name, h.into]).sort(), [["chicken shawarma", "chicken shawarma plate"], ["shawarma", "chicken shawarma plate"]]);
});

test("one reviewer's long description doesn't rename a favourite", () => {
  const g = named(families(names([["pizza", 30], ["margherita pizza", 2]])));
  assert.deepEqual(Object.keys(g).sort(), ["Margherita pizza", "Pizza"]);
});

test("when nearly everyone uses the plain name, it is the dish", () => {
  const f = families(names([["potato", 6], ["garlic potato", 1], ["deep fried potato cube", 1]]), [{ keyword: "garlic potatoes", mentions: 20 }]);
  assert.equal(f.heads.length, 0);
  assert.equal(f.groups.length, 1);
  // Google's wording for it wins over the bare word.
  assert.equal(f.groups[0].name, "Garlic potatoes");
});

test("spelling variants and word order are one name, look-alikes are not", () => {
  const g = named(families(names([["tabbouleh", 3], ["tabouleh", 1], ["karaage chicken", 2], ["chicken karaage", 2], ["chicken tikka", 2], ["chicken tikki", 2]])));
  assert.deepEqual(g["Tabbouleh"], ["tabbouleh", "tabouleh"]);
  assert.equal(Object.keys(g).length, 4);
});

test("a family whose kinds are all well backed keeps them apart", () => {
  const f = families(names([["ramen", 5], ["tonkotsu ramen", 19], ["tonkotsu", 4], ["spicy miso ramen", 4], ["black garlic tonkotsu", 3]]));
  assert.deepEqual(f.groups.map((g) => g.name).sort(), ["Black garlic tonkotsu", "Spicy miso ramen", "Tonkotsu ramen"]);
  assert.deepEqual(f.heads.map((h) => [h.name, h.into]).sort(), [["ramen", "tonkotsu ramen"], ["tonkotsu", "tonkotsu ramen"]]);
});
