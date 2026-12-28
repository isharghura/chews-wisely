import assert from "node:assert/strict";
import { test } from "node:test";
import { follow, linkIn, mapsLink, readLink } from "./link.ts";

// What Google Maps gives for a real place: the address bar, and where its share link leads.
const BAR = "https://www.google.com/maps/place/Elgin+Street+Diner/@45.4149016,-75.6880648,17z/data=!3m1!4b1!4m6!3m5!1s0x4cce05af6e9261e9:0x411076ce3fe338c3!8m2!3d45.4149016!4d-75.6880648!16s%2Fg%2F1vnrq71s?entry=ttu";
const SHARED = "https://www.google.com/maps/place/Elgin+Street+Diner/@45.4149016,-75.6880648,17z/data=!3m1!4b1!4m6!3m5!1s0x4cce05af6e9261e9:0x411076ce3fe338c3!8m2!3d45.4149016!4d-75.6880648!16s%2Fg%2F1vnrq71s!18m1!1e1?entry=tts&skid=abc";

test("a place's page says which place, what it's called and where", () => {
  for (const link of [BAR, SHARED]) {
    assert.deepEqual(readLink(new URL(link)), { cid: "411076ce3fe338c3", name: "Elgin Street Diner", at: { lat: 45.4149016, lng: -75.6880648 } });
  }
});

test("the other shapes a link to a place comes in", () => {
  // From the phone app: the name and address run together, and no "@".
  assert.deepEqual(readLink(new URL("https://www.google.com/maps/place/Elgin+Street+Diner,+374+Elgin+St,+Ottawa,+ON+K2P+1N1/data=!4m2!3m1!1s0x4cce05af6e9261e9:0x411076ce3fe338c3?utm_source=mstt_1&entry=gps")), {
    cid: "411076ce3fe338c3", name: "Elgin Street Diner, 374 Elgin St, Ottawa, ON K2P 1N1", at: null,
  });
  // The id in "ftid", the name in "q".
  assert.deepEqual(readLink(new URL("https://maps.google.com/?q=Elgin+Street+Diner,+374+Elgin+St&ftid=0x4cce05af6e9261e9:0x411076ce3fe338c3&entry=gps")), {
    cid: "411076ce3fe338c3", name: "Elgin Street Diner, 374 Elgin St", at: null,
  });
  // The number in decimal, as in the "Map" link on our own pages.
  assert.equal(readLink(new URL("https://maps.google.com/?cid=4688377840299882691")).cid, "411076ce3fe338c3");
  // Another country's Google, an accent in the name.
  assert.equal(readLink(new URL("https://www.google.co.uk/maps/place/Caf%C3%A9+D%C3%A9lice/@51.5,-0.12,17z/data=!4m2!3m1!1s0x0:0x00ab12cd34ef5678")).name, "Café Délice");
  assert.equal(readLink(new URL("https://www.google.co.uk/maps/place/Caf%C3%A9+D%C3%A9lice/@51.5,-0.12,17z/data=!4m2!3m1!1s0x0:0x00ab12cd34ef5678")).cid, "ab12cd34ef5678");
});

test("a link that isn't one place gives a name to search by, or nothing", () => {
  // A search: no place yet, but the words are worth looking up, near where the map was.
  assert.deepEqual(readLink(new URL("https://www.google.com/maps/search/ramen+ottawa/@45.42,-75.69,14z")), { cid: null, name: "ramen ottawa", at: { lat: 45.42, lng: -75.69 } });
  // Directions have a place at each end. Neither is picked.
  assert.equal(readLink(new URL("https://www.google.com/maps/dir/Home/Elgin+Street+Diner/data=!4m8!4m7!1m0!1m5!1m1!1s0x4cce05af6e9261e9:0x411076ce3fe338c3!2m2!1d-75.68!2d45.41")).cid, null);
  // A dropped pin is named by its coordinates, which isn't a name.
  assert.deepEqual(readLink(new URL("https://www.google.com/maps/place/45.4149,-75.6880/@45.4149,-75.688,17z")), { cid: null, name: null, at: { lat: 45.4149, lng: -75.688 } });
  // The map with nothing on it.
  assert.deepEqual(readLink(new URL("https://www.google.com/maps/@45.42,-75.69,14z")), { cid: null, name: null, at: { lat: 45.42, lng: -75.69 } });
  // A bad escape doesn't throw.
  assert.equal(readLink(new URL("https://www.google.com/maps/place/100%25+Vegan%ZZ/")).name, "100%25 Vegan%ZZ");
});

test("the link is found in whatever was pasted or shared", () => {
  assert.equal(linkIn("Elgin Street Diner\nhttps://maps.app.goo.gl/AbCdEf123?g_st=ic")?.href, "https://maps.app.goo.gl/AbCdEf123?g_st=ic");
  assert.equal(linkIn("look (https://maps.app.goo.gl/AbCdEf123).")?.href, "https://maps.app.goo.gl/AbCdEf123");
  assert.equal(linkIn("maps.app.goo.gl/AbCdEf123")?.href, "https://maps.app.goo.gl/AbCdEf123");
  assert.equal(linkIn("Elgin Street Diner"), null);
  assert.equal(linkIn("St. Anthony's"), null);
});

test("only Google Maps counts, and only its short links are ever followed", () => {
  assert.equal(mapsLink(new URL("https://maps.app.goo.gl/AbCdEf123")), "short");
  assert.equal(mapsLink(new URL("https://goo.gl/maps/AbCdEf123")), "short");
  assert.equal(mapsLink(new URL(BAR)), "long");
  assert.equal(mapsLink(new URL("https://maps.google.com/?cid=1")), "long");
  assert.equal(mapsLink(new URL("https://www.google.com.au/maps/place/X")), "long");
  for (const not of [
    "https://www.google.com/search?q=maps", "https://goo.gl/abc", "https://maps.app.goo.gl/", "https://maps.app.goo.gl.evil.com/x", "https://evil.com/maps/place/X",
    "https://google.evil.com/maps/place/X", "https://google.xyz.io/maps/place/X", "https://notgoogle.com/maps", "ftp://maps.app.goo.gl/x", "https://yelp.com/biz/x",
  ]) assert.equal(mapsLink(new URL(not)), null, not);
});

const answer = (status: number, location?: string) => new Response(null, { status, headers: location ? { Location: location } : {} });

test("a share link is followed to the place it stands for", async () => {
  const asked: string[] = [];
  const to = await follow(new URL("https://maps.app.goo.gl/AbCdEf123"), async (url, init) => {
    asked.push(url);
    assert.equal(init.redirect, "manual");
    return answer(302, SHARED);
  });
  assert.equal(to?.href, SHARED);
  assert.deepEqual(asked, ["https://maps.app.goo.gl/AbCdEf123"]);
});

test("an old share link that points at a new one takes two steps, and a cookie question is stepped over", async () => {
  const hops: Record<string, Response> = {
    "https://goo.gl/maps/old": answer(301, "https://maps.app.goo.gl/new"),
    "https://maps.app.goo.gl/new": answer(302, `https://consent.google.com/m?continue=${encodeURIComponent(BAR)}&gl=DE`),
  };
  assert.equal((await follow(new URL("https://goo.gl/maps/old"), async (url) => hops[url]))?.href, BAR);
});

test("a share link that leads anywhere else is dropped, and nothing else is asked", async () => {
  const asked: string[] = [];
  const get = (to: Response) => async (url: string) => (asked.push(url), to);
  assert.equal(await follow(new URL("https://maps.app.goo.gl/x"), get(answer(302, "https://evil.com/maps/place/X"))), null);
  assert.equal(await follow(new URL("https://maps.app.goo.gl/x"), get(answer(302, "http://169.254.169.254/latest"))), null);
  assert.equal(await follow(new URL("https://maps.app.goo.gl/x"), get(answer(404))), null);
  assert.equal(await follow(new URL("https://maps.app.goo.gl/x"), get(answer(200))), null);
  assert.equal(await follow(new URL("https://maps.app.goo.gl/x"), async () => { throw new Error("offline"); }), null);
  // Going round in circles stops after three.
  assert.equal(await follow(new URL("https://maps.app.goo.gl/loop"), get(answer(302, "https://maps.app.goo.gl/loop"))), null);
  assert.ok(asked.every((u) => u.startsWith("https://maps.app.goo.gl/")), asked.join(" "));
  // A long link is never fetched at all.
  let fetched = false;
  assert.equal(await follow(new URL(BAR), async () => ((fetched = true), answer(200))), null);
  assert.equal(fetched, false);
});
