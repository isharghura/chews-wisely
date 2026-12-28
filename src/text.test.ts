import assert from "node:assert/strict";
import { test } from "node:test";
import { looseLike, nameHas, words } from "./text.ts";

test("a typed name finds the place whatever the accents, capitals or dots", () => {
  assert.equal(nameHas("Bâton Rouge Grillhouse & Bar", words("baton rouge")), true);
  assert.equal(nameHas("Raphaël Peruvian Cuisine", words("Raphael")), true);
  assert.equal(nameHas("Mr. Fez Shawarma (Downtown)", words("mr fez")), true);
  assert.equal(nameHas("Mr. Fez Shawarma (Downtown)", words("fez sha")), true);
});

test("every typed word has to be in the name", () => {
  assert.equal(nameHas("Shawarma Palace", words("shawarma king")), false);
  assert.equal(nameHas("Sansotei Ramen", words("thali")), false);
});

test("nothing typed finds nothing", () => {
  assert.equal(nameHas("Sansotei Ramen", words("")), false);
  assert.equal(nameHas("Sansotei Ramen", words("한양")), false);
});

test("the database pattern lets an accent stand where a plain letter was typed", () => {
  assert.equal(looseLike("baton"), "%b_t__%");
  // Letters that never carry an accent are kept, so the pattern still narrows things down.
  assert.equal(looseLike("fez"), "%f_z%");
});
