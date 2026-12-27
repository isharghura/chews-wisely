import assert from "node:assert/strict";
import { test } from "node:test";
import { box, metres, ringFor, RINGS, snap, spot, walkMinutes } from "./geo.ts";

const hill = { lat: 45.4236, lng: -75.7009 }; // Parliament Hill
const market = { lat: 45.4275, lng: -75.6924 }; // ByWard Market

test("distance between two known spots", () => {
  const d = metres(hill, market);
  assert.ok(d > 760 && d < 840, `about 800 m, got ${Math.round(d)}`);
  assert.equal(metres(hill, hill), 0);
});

test("each ring's reach matches the walk it is named for", () => {
  for (const r of RINGS) assert.equal(walkMinutes(r.metres), r.minutes);
  assert.equal(walkMinutes(10), 1);
  assert.equal(ringFor(10).metres, 600);
  assert.equal(ringFor(7).minutes, 5); // anything else falls back to the smallest
});

test("pins close together share a grid point, and it stays near them", () => {
  const ring = ringFor(5);
  const a = snap(hill, ring);
  // 25 m or so from the grid point, on either side of it.
  assert.deepEqual(snap({ lat: a.lat + 0.0002, lng: a.lng + 0.0002 }, ring), a);
  assert.deepEqual(snap({ lat: a.lat - 0.0002, lng: a.lng - 0.0002 }, ring), a);
  assert.ok(metres(hill, a) <= ring.metres / 2, "the grid point is inside the ring");
  assert.notDeepEqual(snap(market, ring), a);
  // Far north the grid still works: longitude lines are close together there.
  const north = { lat: 69.65, lng: 18.96 };
  assert.ok(metres(north, snap(north, ringFor(20))) <= 600 * 0.75);
});

test("the box holds everything in reach", () => {
  const b = box(hill, 300);
  assert.ok(Math.abs(metres(hill, { lat: hill.lat, lng: b.east }) - 300) < 3);
  assert.ok(Math.abs(metres(hill, { lat: b.north, lng: hill.lng }) - 300) < 3);
  assert.ok(market.lat > b.north, "the market is outside a 300 m box");
});

test("only real coordinates make a spot", () => {
  assert.deepEqual(spot(45, -75), { lat: 45, lng: -75 });
  assert.equal(spot(null, -75), null);
  assert.equal(spot(95, 10), null);
});
