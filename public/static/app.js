// Chews Wisely: the whole page. Three views (search, the map, and one restaurant), no framework.

const app = document.getElementById("app");

// ---------- Small helpers

/** Builds an element. Text always goes in as text, never as HTML: reviews are strangers' words. */
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : String(kid));
  return el;
}

const n = (x) => Number(x).toLocaleString("en");
const plural = (count, one, many = one + "s") => `${n(count)} ${count === 1 ? one : many}`;
const lowerFirst = (s) => (/^[A-Z][a-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s);
const monthYear = (iso) => (iso ? new Date(iso).toLocaleDateString("en", { month: "short", year: "numeric" }) : "");
const dayMonth = (iso) => (iso ? new Date(iso).toLocaleDateString("en", { month: "short", day: "numeric", year: "numeric" }) : "");

/** Google photo links carry their size at the end. Ask for the size we will actually show. */
function sized(url, width) {
  if (!/googleusercontent\.com|ggpht\.com/.test(url)) return url;
  const at = url.lastIndexOf("=");
  const base = at > url.lastIndexOf("/") ? url.slice(0, at) : url;
  return `${base}=w${width}-h${Math.round(width * 0.75)}-k-no`;
}

/** A photo. If the reviewer has since removed it, it (and the `frame` around it) goes away quietly. */
function img(url, width, frame = null) {
  const el = h("img", { src: sized(url, width), alt: "", loading: "lazy", decoding: "async", referrerpolicy: "no-referrer" });
  el.addEventListener("error", () => {
    const gone = (frame && el.closest(frame)) || el;
    const section = gone.closest("section");
    gone.remove();
    // No photos left to explain.
    if (section && !section.querySelector("img")) section.querySelector(".caption")?.remove();
  });
  return el;
}

async function api(path, options) {
  let res;
  try {
    res = await fetch(path, options);
  } catch {
    return { ok: false, status: 0, data: { message: "You seem to be offline." } };
  }
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

function toast(text) {
  document.querySelector(".toast")?.remove();
  const el = h("div", { class: "toast", role: "status" }, text);
  document.body.append(el);
  setTimeout(() => el.remove(), 2200);
}

const store = {
  get(key, fallback) {
    try {
      return JSON.parse(localStorage.getItem(key)) ?? fallback;
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // private mode: fine, nothing is lost that matters
    }
  },
};

function remember(place, topDish) {
  const slug = place.slug ?? slugOf(place);
  const mine = store.get("cw:recent", []).filter((p) => p.cid !== place.cid);
  mine.unshift({ cid: place.cid, slug, name: place.name, address: place.address, thumbnail: place.thumbnail, topDish: topDish ?? null });
  store.set("cw:recent", mine.slice(0, 6));
}

// ---------- My diet

const DIETS = [
  { id: "vegetarian", talk: "vegetarian food", name: "Vegetarian", yes: "Usually vegetarian", no: "Not vegetarian", unsure: "Can't tell if it's vegetarian" },
  { id: "vegan", talk: "vegan food", name: "Vegan", yes: "Usually vegan", no: "Not vegan", unsure: "Can't tell if it's vegan" },
  { id: "pescatarian", talk: "eating pescatarian", name: "Pescatarian", yes: "No meat", no: "Has meat", unsure: "Can't tell if it has meat" },
  { id: "halal", talk: "halal", name: "Halal", yes: "Should be halal", no: "Not halal", unsure: "Can't tell if it's halal" },
  { id: "gluten", talk: "gluten", name: "Gluten-free", yes: "Usually gluten-free", no: "Has gluten", unsure: "Can't tell about gluten" },
  { id: "dairy", talk: "dairy", name: "Dairy-free", yes: "Usually dairy-free", no: "Has dairy", unsure: "Can't tell about dairy" },
  { id: "nuts", talk: "nut allergies", name: "No nuts", yes: "Usually no nuts", no: "Has nuts", unsure: "Can't tell about nuts" },
  { id: "pork", talk: "not eating pork", name: "No pork", yes: "No pork", no: "Has pork", unsure: "Can't tell about pork" },
];
const myDiet = () => {
  const ids = store.get("cw:diet", []);
  return DIETS.filter((d) => Array.isArray(ids) && ids.includes(d.id));
};
const dietWords = (diets) => diets.map((d) => d.name.toLowerCase()).join(", ");
const notes = (list) => list.map((text, i) => (i ? lowerFirst(text) : text)).join(", ");

/** How a dish sits with the diets that are on: "y" fits them all, "n" breaks one, "?" we can't tell. */
function fitOf(dish, diets) {
  const fits = dish.fits ?? {};
  const broken = diets.filter((d) => fits[d.id] === "n");
  if (broken.length) return { state: "n", note: notes(broken.slice(0, 3).map((d) => d.no)) + (broken.length > 3 ? ", and more" : "") };
  const open = diets.filter((d) => fits[d.id] !== "y");
  // One open question gets a sentence. Several get a short list, or the line runs off the page.
  if (open.length) return { state: "?", note: open.length === 1 ? open[0].unsure : `Can't tell: ${dietWords(open)}` };
  return { state: "y", note: diets.length > 2 ? "Fits your diet, the way it's usually made" : notes(diets.map((d) => d.yes)) };
}

/** The first dish that fits, or failing that the first we can't rule out. */
function bestFit(dishes, diets) {
  const all = dishes.map((d) => fitOf(d, diets));
  let i = all.findIndex((f) => f.state === "y");
  if (i < 0) i = all.findIndex((f) => f.state === "?");
  return i < 0 ? null : { dish: dishes[i], index: i, fit: all[i], fitting: all.filter((f) => f.state === "y").length };
}

const DIET_WARNING = "Diet notes come from dish names and how these dishes are usually made, not from this kitchen. With an allergy, always ask the staff.";

let dietOpen = false; // keeps the list open while you tick more than one

function dietPicker(onChange) {
  const mine = myDiet();
  const box = h("details", { class: "diet", open: dietOpen },
    h("summary", null, "My diet: ", h("b", null, mine.length ? dietWords(mine) : "none set")),
    h("div", { class: "choices" }, DIETS.map((d) =>
      h("label", null,
        h("input", { type: "checkbox", checked: mine.includes(d), onchange: (e) => {
          const ids = new Set(myDiet().map((x) => x.id));
          if (e.target.checked) ids.add(d.id);
          else ids.delete(d.id);
          store.set("cw:diet", [...ids]);
          dietOpen = true;
          onChange();
        } }),
        d.name,
      ))),
    h("p", { class: "fine" }, "Kept on this device, nowhere else. With a diet on, dishes that don't fit are greyed out and the pick becomes the best one that does."),
  );
  box.addEventListener("toggle", () => (dietOpen = box.open));
  return box;
}

const slugOf = (place) =>
  `${place.name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "place"}-${place.cid}`;

/** Replaces the page. Skips the nothings that "cond && element" leaves behind. */
function paint(...kids) {
  app.replaceChildren(...kids.flat().filter((k) => k != null && k !== false));
}

// ---------- Getting around

let view = 0; // bumps on every navigation, so a slow answer never paints over a newer page

function go(url, replace = false) {
  dietOpen = false;
  history[replace ? "replaceState" : "pushState"]({}, "", url);
  route();
  scrollTo(0, 0);
}

function route() {
  view++;
  closeViewer();
  leaveMap?.();
  leaveMap = null;
  const m = location.pathname.match(/^\/r\/([^/]+)\/?$/);
  if (m) showPlace(decodeURIComponent(m[1]));
  else if (/^\/near\/?$/.test(location.pathname)) showNear();
  else showHome(new URLSearchParams(location.search).get("q") ?? "");
}

addEventListener("popstate", route);
document.addEventListener("click", (e) => {
  const a = e.target.closest?.("a[data-link]");
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
  e.preventDefault();
  go(a.getAttribute("href"));
});

const brand = () =>
  h("a", { class: "brand", href: "/", "data-link": true, "aria-label": "Chews Wisely, home" },
    h("img", { src: "/static/logo.svg", alt: "", width: 30, height: 30 }),
    h("span", null, "Chews ", h("em", null, "Wisely")),
  );

// ---------- Home and search

/** Keeps what we know about a place for the next page, so its name is on screen before the server answers. */
const carry = (p) => sessionStorage.setItem(`cw:place:${p.cid}`, JSON.stringify(p));

const stars = (p) => (p.rating ? `${p.rating.toFixed(1)} on Google` : null);

const rated = (p) => (p.rating ? `${p.rating.toFixed(1)}${p.reviews ? ` (${n(p.reviews)})` : ""}` : null);

/** One row in a list of places. `lead` goes first on the second line, for whatever the list is sorted by. */
const placeRow = (p, lead) =>
  h("li", { "data-cid": p.cid },
    h("a", { href: `/r/${p.slug}`, "data-link": true, onclick: () => carry(p) },
      p.thumbnail ? img(p.thumbnail, 160) : h("div", { class: "thumb" }),
      h("div", { class: "txt" },
        h("div", { class: "name" }, p.name),
        // On the map the address is no help, you can see where it is. The rating and the kind of place say more.
        h("div", { class: "where" }, (p.walk ? [lead, rated(p), p.type, lead ? null : p.spend] : [p.address, stars(p)]).filter(Boolean).join(" · ")),
        p.closed ? h("div", { class: "shut" }, "Temporarily closed") : p.open === false && h("div", { class: "shut" }, "Closed right now"),
        p.topDish && h("div", { class: "get" }, `Get the ${lowerFirst(p.topDish)}`),
      ),
      p.walk ? h("span", { class: "walk" }, `${p.walk} min`) : h("span", { class: "chev", "aria-hidden": "true" }, "›"),
    ),
  );

function placeList(places, lead = () => null) {
  const list = h("ul", { class: "places" }, places.map((p) => placeRow(p, lead(p))));
  list.querySelectorAll("img").forEach((i) => i.classList.add("thumb"));
  return list;
}

async function showHome(q) {
  const me = view;
  document.title = "Chews Wisely: know what to get before you sit down";
  const input = h("input", {
    type: "search", name: "q", value: q, placeholder: "Restaurant name", "aria-label": "Restaurant name",
    autocomplete: "off", autocapitalize: "words", enterkeyhint: "search", spellcheck: "false", required: true, minlength: 2, maxlength: 80,
  });
  const results = h("div", { "aria-live": "polite" });
  const under = h("p", { class: "under" });
  const form = h("form", { class: "search", role: "search", onsubmit: (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (text.length >= 2) go(`/?q=${encodeURIComponent(text)}`);
  } }, input, h("button", { type: "submit" }, "Find"));

  paint(
    h("header", { class: "top" }, brand()),
    h("div", { class: "hero" },
      h("h1", null, "Know what to get before you sit down."),
      h("p", null, "Type a restaurant or pick one off the map. It reads the Google reviews and tells you which dish people keep ordering, and how many of them said so."),
    ),
    form,
    !q && h("a", { class: "nearby", href: "/near", "data-link": true }, "Places near me"),
    !q && dietPicker(() => showHome(q)),
    under, results,
  );

  if (q) {
    results.replaceChildren(h("p", { class: "note" }, "Looking…"));
    await search(q, results, under, me);
    return;
  }
  if (matchMedia("(pointer: fine)").matches) input.focus();

  const mine = store.get("cw:recent", []);
  if (mine.length) results.append(h("section", null, h("h2", { class: "label" }, "You looked up"), placeList(mine)));
  const { ok, data } = await api("/api/recent");
  if (me !== view) return;
  const others = ok ? (data.places ?? []).filter((p) => !mine.some((m) => m.cid === p.cid)) : [];
  if (others.length) results.append(h("section", null, h("h2", { class: "label" }, "Others looked up"), placeList(others)));
  if (ok && data.searchOn === false) {
    under.replaceChildren("Search isn't switched on yet. ", h("a", { href: "/r/sample", "data-link": true }, "See an example"), " of what you'll get.");
  }
  results.append(
    h("p", { class: "how" },
      "How it works: we read about a hundred of a place's Google reviews (the most relevant and the newest), note every dish each reviewer talks about and how they felt, then count. Quotes and photos are the reviewers' own. ",
      h("a", { href: "/r/sample", "data-link": true }, "See an example"), ".",
    ),
  );
}

async function search(q, results, under, me) {
  const spot = store.get("cw:spot", null);
  const params = new URLSearchParams({ q });
  if (spot && Date.now() - spot.at < 6 * 3600_000) {
    params.set("lat", spot.lat);
    params.set("lng", spot.lng);
  }
  const { ok, status, data } = await api(`/api/search?${params}`);
  if (me !== view) return;
  if (!ok) {
    results.replaceChildren(
      h("p", { class: "note" }, h("strong", null, status === 503 ? "Search isn't switched on yet. " : ""), status === 503 ? "" : (data.message ?? "Something went wrong. Try again."), status === 503 && h("a", { href: "/r/sample", "data-link": true }, "See an example"), status === 503 && " in the meantime."),
    );
    return;
  }
  const places = data.places ?? [];
  if (!places.length) {
    results.replaceChildren(h("p", { class: "note" }, h("strong", null, "Nothing by that name nearby. "), "Try adding the city, like \u201c", q, " Toronto\u201d."));
  } else {
    results.replaceChildren(h("section", null, h("h2", { class: "label" }, places.length === 1 ? "Is this it?" : "Which one?"), placeList(places)));
  }
  under.replaceChildren(
    "Wrong part of the world? Add the city, or ",
    h("button", { type: "button", onclick: () => nearMe(q) }, "search near me"),
    ".",
  );
}

function nearMe(q) {
  if (!navigator.geolocation) return toast("This browser can't share a location.");
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      store.set("cw:spot", { lat: pos.coords.latitude.toFixed(3), lng: pos.coords.longitude.toFixed(3), at: Date.now() });
      route();
    },
    () => toast("Couldn't get your location. Add the city instead."),
    { maximumAge: 600_000, timeout: 8000 },
  );
}

// ---------- Near me: a map with a pin you can move

// The same three rings the server knows: minutes on foot, and how far that is in a straight line.
const RINGS = [{ minutes: 5, metres: 300 }, { minutes: 10, metres: 600 }, { minutes: 20, metres: 1200 }];
// The folder is named for the version, so browsers can keep these files for good.
const MAP_FILES = "/static/vendor/maplibre-6.23.1";
const AROUND_THE_WORLD = 40_075_016.686; // metres, at the equator

// The ways to order what's inside the ring. `needs` says the order only means something for places that have been read.
const usuals = (p) => (p.usuals ? `${p.usuals} ${p.usuals === 1 ? "usual" : "usuals"}` : null);
const SORTS = [
  { id: "closest", name: "Closest", by: (a, b) => a.metres - b.metres },
  { id: "overall", name: "Best overall", hint: "Stars, weighed by how many people gave them.", by: (a, b) => (b.overall ?? 0) - (a.overall ?? 0) },
  { id: "reviewed", name: "Most reviewed", by: (a, b) => (b.reviews ?? 0) - (a.reviews ?? 0) },
  { id: "gems", name: "Hidden gems", hint: "4.5 stars or better, and not many reviews yet.", only: (p) => p.gem, by: (a, b) => (b.overall ?? 0) - (a.overall ?? 0), none: "No hidden gems inside the ring. Try a longer walk." },
  { id: "food", name: "Best food", hint: "How reviewers scored the food itself, apart from the service.", needs: (p) => p.food !== null, by: (a, b) => b.food - a.food, lead: (p) => (p.food !== null ? `Food ${p.food.toFixed(1)}` : null) },
  { id: "value", name: "Best value", hint: "Good food for less than is usual around here.", needs: (p) => p.value !== null, by: (a, b) => b.value - a.value, lead: (p) => (p.value !== null ? [p.spend, usuals(p)].filter(Boolean).join(", ") : null) },
  { id: "dishes", name: "Best dishes", hint: "The dishes reviewers praise most, across every place read here.", needs: (p) => p.dishes.length > 0 },
  // Only offered when a diet is set. Ranks places by their most praised dish that fits it.
  { id: "diet", name: "Best for my diet", diet: true, needs: (p) => !!p.fed, by: (a, b) => (b.fed.fit.state === "y") - (a.fed.fit.state === "y") || b.fed.dish.backers - a.fed.dish.backers,
    lead: (p) => (p.fed ? `${p.fed.dish.name}${p.fed.fit.state === "y" ? (p.fed.fitting > 1 ? `, and ${p.fed.fitting - 1} more that fit` : "") : " (can't tell)"}` : null) },
];

/** Reads one place start to finish without showing its page. Resolves to { ok } or { ok: false, out, message }. */
async function readQuietly(cid) {
  let res;
  try {
    res = await fetch(`/api/place/${cid}/read`, { method: "POST" });
  } catch {
    return { ok: false, message: "You seem to be offline." };
  }
  if (res.status === 202) {
    // Someone else is reading it right now. Give them a minute.
    for (let i = 0; i < 25; i++) {
      await new Promise((r) => setTimeout(r, 3000));
      const { ok, data } = await api(`/api/place/${cid}`);
      if (ok && data.analysis) return { ok: true };
      if (ok && !data.running) break;
    }
    return { ok: false, message: "That one is taking too long." };
  }
  const text = await res.text().catch(() => "");
  let last = {};
  try {
    last = JSON.parse(text.trim().split("\n").pop() || "{}");
  } catch {
    // not JSON: treated as a failure below
  }
  if (last.done === true) return { ok: true };
  return { ok: false, out: last.error === "out", stop: res.status === 429 || last.error === "out", message: last.message ?? "Something went wrong reading the reviews." };
}

let leaveMap = null; // puts the map away when the page changes
let mapLibrary = null;

/** The map code is big, so it only loads when someone opens the map. */
function loadMapLibrary() {
  if (!mapLibrary) {
    document.head.append(h("link", { rel: "stylesheet", href: `${MAP_FILES}/maplibre-gl.css` }));
    mapLibrary = import(`${MAP_FILES}/maplibre-gl.mjs`);
    mapLibrary.catch(() => (mapLibrary = null));
  }
  return mapLibrary;
}

const locate = () =>
  new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: true, maximumAge: 60_000, timeout: 10_000 },
    );
  });

async function showNear() {
  const me = view;
  document.title = "Places near me · Chews Wisely";

  // Coming back from a restaurant: the map should be where you left it.
  let back = null;
  try {
    back = JSON.parse(sessionStorage.getItem("cw:near"));
  } catch {
    // nothing saved
  }
  let ring = RINGS.find((r) => r.minutes === back?.ring) ?? RINGS[0];
  let diets = myDiet();
  let sort = SORTS.find((s) => s.id === back?.sort && (!s.diet || diets.length)) ?? SORTS[0];
  let shown = null; // the last answer from the server, so changing the order doesn't ask again

  const canvas = h("div", { class: "canvas" });
  const ringEl = h("div", { class: "ring" });
  const pin = h("div", { class: "pin" });
  const here = h("button", { class: "here", type: "button" }, "My location");
  const box = h("div", { class: "mapbox" }, canvas, ringEl, pin, here);
  const reach = h("p", { class: "reach" });
  const order = h("select", { "aria-label": "Sort by", onchange: () => {
    sort = SORTS.find((s) => s.id === order.value) ?? SORTS[0];
    remember();
    if (shown) draw(shown);
  } });
  const options = () => order.replaceChildren(...SORTS.filter((s) => !s.diet || diets.length).map((s) => h("option", { value: s.id, selected: s === sort }, s.name)));
  options();
  const sorting = h("p", { class: "sorting" }, "Sorted by ", order);
  // Changing the diet re-ranks what's already on screen. Nothing is asked again.
  const dietBox = h("div");
  const drawDiet = () => dietBox.replaceChildren(dietPicker(() => {
    diets = myDiet();
    if (sort.diet && !diets.length) sort = SORTS[0];
    options();
    drawDiet();
    remember();
    if (shown) draw(shown);
  }));
  drawDiet();
  const results = h("div", { "aria-live": "polite" }, h("p", { class: "note" }, "Opening the map…"));
  paint(h("header", { class: "top" }, brand()), box, reach, sorting, dietBox, results);

  const first = back ?? (await firstSpot());
  let lib;
  try {
    lib = await loadMapLibrary();
  } catch {
    lib = null;
  }
  if (me !== view) return;
  if (!lib) {
    results.replaceChildren(h("p", { class: "note" }, h("strong", null, "The map didn't load. "), "Check your connection, or ", h("a", { href: "/", "data-link": true }, "search by name"), "."));
    return;
  }

  // How far to zoom so the ring fills most of the map.
  const zoomFor = (lat) => {
    const across = Math.min(box.clientWidth, box.clientHeight) * 0.84;
    return Math.log2((AROUND_THE_WORLD * Math.cos((lat * Math.PI) / 180) * across) / (512 * 2 * ring.metres));
  };

  const dark = matchMedia("(prefers-color-scheme: dark)").matches;
  let map;
  try {
    map = new lib.Map({
      container: canvas,
      style: `https://tiles.openfreemap.org/styles/${dark ? "dark" : "positron"}`,
      center: first ? [first.lng, first.lat] : [0, 20],
      zoom: first ? (back?.zoom ?? zoomFor(first.lat)) : 1,
      // The pin sits in the middle, so zooming has to keep the middle where it is.
      scrollZoom: { around: "center" },
      touchZoomRotate: { around: "center" },
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
      attributionControl: { compact: true },
    });
    map.touchZoomRotate.disableRotation();
    map.keyboard.disableRotation();
  } catch {
    results.replaceChildren(h("p", { class: "note" }, h("strong", null, "This browser can't draw the map. "), h("a", { href: "/", "data-link": true }, "Search by name"), " instead."));
    return;
  }
  leaveMap = () => map.remove();

  const markers = new Map(); // cid -> { marker, el }
  let chosen = null;
  let asked = 0;
  let lookOnArrival = false; // the first time we land on where you really are, look without being asked
  let you = null;

  const choose = (cid) => {
    chosen = cid;
    for (const [id, m] of markers) m.el.classList.toggle("on", id === cid);
    for (const li of results.querySelectorAll("li[data-cid]")) li.classList.toggle("on", li.dataset.cid === cid);
    placeLabel();
  };

  // The name tag sits above its dot, unless that would push it off the edge of the map.
  const placeLabel = () => {
    const m = markers.get(chosen);
    if (!m) return;
    const { x, y } = map.project(m.marker.getLngLat());
    m.el.classList.toggle("low", y < 64);
    m.el.classList.toggle("left", x < 120);
    m.el.classList.toggle("right", x > box.clientWidth - 120);
  };

  const sizeRing = () => {
    const { lat } = map.getCenter();
    const metresPerPixel = (AROUND_THE_WORLD * Math.cos((lat * Math.PI) / 180)) / (512 * 2 ** map.getZoom());
    ringEl.style.width = ringEl.style.height = `${(2 * ring.metres) / metresPerPixel}px`;
  };

  const drawReach = () => {
    reach.replaceChildren(
      "Within a ",
      ...RINGS.map((r) =>
        h("button", { type: "button", "aria-pressed": String(r === ring), "aria-label": `${r.minutes} minute walk`, onclick: () => {
          if (r === ring) return;
          ring = r;
          drawReach();
          sizeRing();
          const c = map.getCenter();
          map.easeTo({ center: c, zoom: zoomFor(c.lat) }); // ends in a "moveend", which fetches the list
        } }, r.minutes),
      ),
      " minute walk",
    );
  };

  function draw(data, problem) {
    const places = data?.places ?? [];
    // Dots: keep the ones still in the ring, so they don't blink every time the map moves.
    const keep = new Set(places.map((p) => p.cid));
    for (const [cid, m] of markers) {
      if (!keep.has(cid)) {
        m.marker.remove();
        markers.delete(cid);
      }
    }
    for (const p of places) {
      if (markers.has(p.cid)) continue;
      // First tap names the place, second tap opens it.
      const el = h("a", { class: `dot${p.read ? " read" : ""}`, href: `/r/${p.slug}`, "data-link": true, "aria-label": p.name, onclick: (e) => {
        if (chosen === p.cid) return carry(p);
        e.preventDefault();
        e.stopPropagation();
        choose(p.cid);
      } }, h("span", null, p.name, " ›"));
      markers.set(p.cid, { el, marker: new lib.Marker({ element: el }).setLngLat([p.lng, p.lat]).addTo(map) });
    }
    if (chosen && !keep.has(chosen)) chosen = null;

    const lookButton = (text) => h("button", { class: "look", type: "button", onclick: look }, text);
    const kids = [];
    shown = problem ? null : data;
    if (places.length) kids.push(...listing(places, data));
    if (problem) kids.push(h("p", { class: "note" }, problem));
    // An order that depends on reads has its own footer (how many are read, and a button to read more).
    else if (sort.needs && places.length) void 0;
    else if (data.note) kids.push(h("p", { class: "note" }, data.note));
    else if (!data.canLook) kids.push(h("p", { class: "note" }, "Search isn't switched on yet, so the map only shows places that have already been read."));
    else if (!data.looked) {
      kids.push(
        h("p", { class: "note" }, places.length ? "That's only what's already been looked up around here." : "Nobody has looked around here yet."),
        lookButton(places.length ? "Look for more here" : "Find restaurants here"),
      );
    } else if (!places.length) kids.push(h("p", { class: "note" }, h("strong", null, "Nothing inside the ring. "), "Try a longer walk, or move the map."));
    else kids.push(h("p", { class: "note" }, "Google only gives the first 20 or so for a spot. If yours isn't here, ", h("a", { href: "/", "data-link": true }, "search for it by name"), "."));
    results.replaceChildren(...kids);
    choose(chosen);
  }

  /** The list in the chosen order. Orders that depend on a place having been read say how many have been. */
  function listing(places, data) {
    // What each read place can feed you, if a diet is on.
    for (const p of places) p.fed = diets.length && p.dishes.length ? bestFit(p.dishes, diets) : null;
    const pick = sort.only ? places.filter(sort.only) : places;
    const have = sort.needs ? pick.filter(sort.needs) : pick;
    const rest = sort.needs ? pick.filter((p) => !sort.needs(p)).sort((a, b) => (b.overall ?? 0) - (a.overall ?? 0)) : [];
    const out = [];

    if (sort.id === "dishes") {
      // With a diet on, dishes that don't fit drop out, and the ones we can't tell about say so.
      // No more than three from any one place, or a single busy kitchen fills the list.
      const dishes = have.flatMap((p) => p.dishes.map((d) => ({ ...d, place: p, fit: diets.length ? fitOf(d, diets) : null })).filter((d) => d.fit?.state !== "n").slice(0, 3))
        .sort((a, b) => (b.fit?.state === "y") - (a.fit?.state === "y") || b.score - a.score).slice(0, 12);
      if (dishes.length) {
        const list = h("ul", { class: "places" }, dishes.map((d) =>
          h("li", null,
            h("a", { href: `/r/${d.place.slug}`, "data-link": true, onclick: () => carry(d.place) },
              d.photo ? img(d.photo, 160) : h("div", { class: "thumb" }),
              h("div", { class: "txt" },
                h("div", { class: "name" }, d.name),
                h("div", { class: "where" }, `${d.place.name} · ${n(d.backers)} of ${n(d.read)} reviews`),
                d.fit && h("div", { class: `fitnote ${d.fit.state === "y" ? "yes" : ""}` }, d.fit.note),
              ),
              h("span", { class: "walk" }, `${d.place.walk} min`),
            ),
          )));
        list.querySelectorAll("img").forEach((i) => i.classList.add("thumb"));
        out.push(h("section", null, h("p", { class: "hint" }, sort.hint, diets.length ? ` Only ones that could suit a ${dietWords(diets)} diet.` : ""), list));
      }
    } else if (have.length) {
      const hint = sort.diet ? `Places by their most praised dish that suits a ${dietWords(diets)} diet.` : sort.hint;
      out.push(h("section", null, hint && h("p", { class: "hint" }, hint), placeList([...have].sort(sort.by), sort.lead), sort.diet && h("p", { class: "fine" }, DIET_WARNING)));
    } else if (sort.none) {
      out.push(h("p", { class: "note" }, sort.none));
    }

    if (sort.needs) {
      const unread = rest.filter((p) => !p.read && !p.closed);
      const batch = unread.slice(0, 5);
      out.push(
        h("p", { class: "note" },
          sort.diet ? (() => {
            const readHere = pick.filter((p) => p.read).length;
            return readHere ? `${n(have.length)} of the ${plural(readHere, "place")} read here ${have.length === 1 ? "has" : "have"} something for you.` : "None of the places here have been read yet, so there's nothing to rank.";
          })()
          : have.length ? `${n(have.length)} of the ${n(pick.length)} places here ${have.length === 1 ? "has" : "have"} been read.` : "None of the places here have been read yet, so there's nothing to rank.",
          sort.id === "value" && !data.usual && have.length === 0 && places.some((p) => p.read) ? " Value needs three read places nearby to know what's usual." : "",
        ),
      );
      if (batch.length && data.canLook) {
        out.push(
          h("button", { class: "look", type: "button", onclick: (e) => readBatch(batch, e.currentTarget) }, `Read ${batch.length === 1 ? "one more" : `the next ${batch.length}`}`),
          h("p", { class: "fine" }, "Starts with the best rated. About half a minute each."),
        );
      }
      if (rest.length && sort.id !== "dishes") out.push(h("section", null, h("h2", { class: "label" }, "Not read yet"), placeList(rest)));
    }
    return out;
  }

  async function readBatch(batch, button) {
    const status = h("p", { class: "note", role: "status" });
    button.nextElementSibling?.remove();
    button.replaceWith(status);
    let done = 0;
    for (const p of batch) {
      status.textContent = `Reading ${p.name} (${done + 1} of ${batch.length})…`;
      const r = await readQuietly(p.cid);
      if (me !== view) return;
      if (r.ok) done++;
      else if (r.stop) {
        toast(r.out ? "The free AI has hit today's limit." : r.message);
        break;
      }
    }
    status.textContent = done ? `Read ${plural(done, "place")}.` : "Couldn't read any just now.";
    refresh();
  }

  const spotNow = () => {
    const c = map.getCenter();
    return { lat: c.lat.toFixed(5), lng: c.lng.toFixed(5) };
  };
  const remember = () => {
    const at = spotNow();
    sessionStorage.setItem("cw:near", JSON.stringify({ lat: Number(at.lat), lng: Number(at.lng), ring: ring.minutes, zoom: map.getZoom(), sort: sort.id }));
  };

  async function refresh() {
    const at = spotNow();
    const arrived = lookOnArrival;
    lookOnArrival = false;
    remember();
    if (map.getZoom() < 11) {
      // Zoomed out to a whole city or country: the ring is a speck, so there is nothing sensible to list.
      asked++;
      return draw({ places: [], looked: true, canLook: true }, "Zoom in to where you are, or tap My location.");
    }
    const mine = ++asked;
    const { ok, data } = await api(`/api/near?lat=${at.lat}&lng=${at.lng}&ring=${ring.minutes}`);
    if (me !== view || mine !== asked) return;
    if (!ok) return draw(null, data.message ?? "Couldn't load what's around here. Try again.");
    if (arrived && !data.looked && data.canLook && !data.note) return look();
    draw(data);
  }

  async function look() {
    const at = spotNow();
    const mine = ++asked;
    results.querySelector(".look")?.replaceWith(h("p", { class: "note" }, "Asking Google what's around here…"));
    if (!results.childNodes.length || results.querySelector(".note")?.textContent === "Opening the map…") {
      results.replaceChildren(h("p", { class: "note" }, "Asking Google what's around here…"));
    }
    const { ok, data } = await api(`/api/near?lat=${at.lat}&lng=${at.lng}&ring=${ring.minutes}`, { method: "POST" });
    if (me !== view || mine !== asked) return;
    if (!ok) return draw({ places: [], looked: true, canLook: true }, data.message ?? "That didn't work. Try again in a minute.");
    draw(data);
  }

  let timer = 0;
  map.on("move", sizeRing);
  map.on("movestart", () => pin.classList.add("up"));
  map.on("moveend", () => {
    pin.classList.remove("up");
    placeLabel();
    clearTimeout(timer);
    timer = setTimeout(refresh, 250);
  });

  async function goToMe(announce) {
    here.disabled = true;
    const spot = await locate();
    here.disabled = false;
    if (me !== view) return;
    if (!spot) {
      if (announce) toast("Couldn't get your location. Move the map instead.");
      return;
    }
    store.set("cw:spot", { lat: spot.lat.toFixed(3), lng: spot.lng.toFixed(3), at: Date.now() });
    if (!you) you = new lib.Marker({ element: h("div", { class: "you", "aria-label": "You are here" }) });
    you.setLngLat([spot.lng, spot.lat]).addTo(map);
    lookOnArrival = true;
    asked++; // whatever was being fetched for the rough starting point no longer matters
    map.jumpTo({ center: [spot.lng, spot.lat], zoom: zoomFor(spot.lat) });
  }
  here.addEventListener("click", () => goToMe(true));

  drawReach();
  sizeRing();
  if (back) refresh();
  else {
    if (first) refresh();
    else draw({ places: [], looked: true, canLook: true }, "Move the map to where you are, or tap My location.");
    goToMe(false);
  }
}

/** A rough starting point while the phone works out where it really is. */
async function firstSpot() {
  const spot = store.get("cw:spot", null);
  if (spot && Date.now() - spot.at < 6 * 3600_000) return { lat: Number(spot.lat), lng: Number(spot.lng) };
  const { ok, data } = await api("/api/near");
  return ok ? data.at : null;
}

// ---------- One restaurant

function placeHead(place, extra) {
  const maps = place.cid && /^[0-9a-f]+$/.test(place.cid) ? `https://maps.google.com/?cid=${BigInt("0x" + place.cid)}` : null;
  return h("div", { class: "place" },
    h("h1", null, place.name),
    h("p", { class: "meta" },
      [place.type, place.address].filter(Boolean).join(" · "),
      place.rating ? h("span", null, (place.type || place.address ? " · " : "") + stars(place) + (place.reviews ? ` (${plural(place.reviews, "review")})` : "")) : null,
      maps && h("span", null, " · ", h("a", { href: maps, target: "_blank", rel: "noopener" }, "Map")),
      place.address && h("span", null, " · ", h("a", { href: `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${place.name}, ${place.address}`)}`, target: "_blank", rel: "noopener" }, "Directions")),
    ),
    // Hours go stale, but a closure is worth knowing before you set out.
    /\b(temporarily|permanently) closed\b/i.test(place.open ?? "") && h("p", { class: "flag" }, `Google lists this place as ${place.open.toLowerCase()}.`),
    extra,
  );
}

function topBar(place, analysis) {
  const share = async () => {
    const top = analysis?.dishes[0];
    const title = top ? `At ${place.name}, get the ${lowerFirst(top.name)}` : `What to order at ${place.name}`;
    try {
      if (navigator.share) await navigator.share({ title, text: title, url: location.href });
      else {
        await navigator.clipboard.writeText(location.href);
        toast("Link copied");
      }
    } catch {
      // closed the share sheet: nothing to do
    }
  };
  return h("header", { class: "top" }, brand(), analysis && h("button", { class: "plain", type: "button", onclick: share }, "Share"));
}

function message(place, strong, text, action) {
  paint(
    topBar(place),
    place ? placeHead(place) : null,
    h("p", { class: "note" }, h("strong", null, strong + " "), text, action ? " " : null, action),
  );
}

async function showPlace(slug) {
  const me = view;
  if (slug === "sample") {
    const res = await fetch("/static/sample.json").then((r) => r.json()).catch(() => null);
    if (me !== view) return;
    return res ? showAnalysis(res) : message(null, "Couldn't load the example.", "");
  }
  const cid = slug.split("-").pop();
  let known = null;
  try {
    known = JSON.parse(sessionStorage.getItem(`cw:place:${cid}`));
  } catch {
    // no saved copy: the server will tell us
  }
  if (known) paint(topBar(known), placeHead(known), waiting().el);
  else paint(topBar({ name: "" }), h("p", { class: "note" }, "Opening…"));

  const { ok, data } = await api(`/api/place/${cid}`);
  if (me !== view) return;
  if (!ok) return message(known, "Can't find that place.", "", h("a", { href: "/", "data-link": true }, "Search for it by name."));
  if (data.analysis) return showAnalysis(data.analysis, data.stale && data.canRead, data);
  if (!data.canRead) return message(data.place, "Search isn't switched on yet.", "This place hasn't been read.", h("a", { href: "/r/sample", "data-link": true }, "See an example."));
  read(data.place, data.running, me);
}

function waiting() {
  const step = h("p", { class: "step" }, "Pulling reviews from Google Maps");
  const sub = h("p", { class: "sub" }, "");
  const fill = h("i");
  const el = h("div", { class: "wait", role: "status" },
    h("img", { src: "/static/logo.svg", alt: "" }),
    step, sub, h("div", { class: "track" }, fill),
    h("p", { class: "fine" }, "The first read of a place takes about half a minute. After that it opens instantly, for everyone."),
  );
  return {
    el,
    set(p) {
      if (p.stage === "reviews") {
        sub.textContent = `${n(p.count)} so far`;
        fill.style.width = `${Math.min(30, 6 + p.count / 5)}%`;
      } else if (p.stage === "reading") {
        step.textContent = `Reading ${plural(p.count, "review")}`;
        sub.textContent = p.done ? `${Math.round((p.done / p.of) * 100)}% read` : "Noting who ordered what";
        fill.style.width = `${30 + (p.done / p.of) * 55}%`;
      } else if (p.stage === "ranking") {
        step.textContent = "Counting the votes";
        sub.textContent = "Nearly there";
        fill.style.width = "92%";
      }
    },
  };
}

/** The model that reads reviews has a free daily allowance. It comes back at midnight UTC, shown in the visitor's own time. */
function outForToday(place) {
  const back = new Date();
  back.setUTCHours(24, 0, 0, 0);
  const at = back.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  // The reset is meant to be at midnight UTC. I've watched it turn up close to four hours late.
  const when = new Date().getUTCHours() < 5 ? `It was due back at ${at} and can run a few hours late.` : `It resets around ${at}.`;
  message(place, "That's all for today.", `The free AI that reads the reviews has hit its daily limit. ${when} Places that are already read still open.`);
}

async function read(place, alreadyRunning, me) {
  document.title = `${place.name} · Chews Wisely`;
  const w = waiting();
  paint(topBar(place), placeHead(place), w.el);
  const failed = (text) =>
    message(place, "That didn't work.", text ?? "Something went wrong reading the reviews.", h("button", { class: "plain", type: "button", onclick: () => route() }, "Try again"));

  // Someone else is already having this place read: wait for their result.
  const wait = async () => {
    w.set({ stage: "reading", count: 100, done: 0, of: 1 });
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 3000));
      if (me !== view) return;
      const { ok, data } = await api(`/api/place/${place.cid}`);
      if (ok && data.analysis) return showAnalysis(data.analysis, false, data);
      if (ok && !data.running) return failed();
    }
    failed("It's taking too long. Try again in a minute.");
  };
  if (alreadyRunning) return wait();

  let res;
  try {
    res = await fetch(`/api/place/${place.cid}/read`, { method: "POST" });
  } catch {
    return failed("You seem to be offline.");
  }
  if (me !== view) return;
  if (res.status === 202) return wait();
  if (!res.ok || !res.body || !(res.headers.get("Content-Type") ?? "").includes("ndjson")) {
    const data = await res.json().catch(() => ({}));
    if (data.done && data.analysis) return showAnalysis(data.analysis, false, data);
    if (data.error === "out") return outForToday(place);
    return message(place, res.status === 429 ? "Hold on." : "That didn't work.", data.message ?? "Something went wrong.");
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop();
      for (const line of lines) {
        if (!line.trim()) continue;
        const msg = JSON.parse(line);
        if (me !== view) return;
        // Progress lines carry a "done" count of their own, so only the last line's true means finished.
        if (msg.done === true) return showAnalysis(msg.analysis, false, msg);
        if (msg.error) return msg.error === "out" ? outForToday(place) : failed(msg.message);
        w.set(msg);
      }
    }
  } catch {
    // connection dropped mid-read: the server finishes anyway, so wait for it
  }
  if (me === view) wait();
}

// ---------- The answer

function quoteList(quotes, max) {
  return h("div", { class: "quotes" },
    quotes.slice(0, max).map((q) =>
      h("blockquote", null,
        h("p", null, `\u201c${q.text}\u201d`),
        h("footer", null,
          q.link ? h("a", { href: q.link, target: "_blank", rel: "noopener" }, q.author) : q.author,
          [q.rating ? `${q.rating} of 5` : null, monthYear(q.date)].filter(Boolean).map((t) => ` · ${t}`),
        ),
      ),
    ),
  );
}

function photoStrip(photos, name) {
  if (!photos.length) return null;
  return h("div", { class: "strip" },
    photos.map((p, i) => h("button", { type: "button", "aria-label": `Photo ${i + 1} from a review that mentions ${name}`, onclick: () => openViewer(photos, i) }, img(p.url, 320, "button"))),
  );
}

/** Everyone behind a dish: those who name it, and those who praise its whole family ("the shawarma"). */
const backers = (d) => d.fans + (d.general?.fans ?? 0);

function praise(d, read) {
  const rest = [d.raves ? `${n(d.raves)} of them rave about it` : "", d.complaints ? plural(d.complaints, "complaint") : ""].filter(Boolean).join(", ");
  if (!d.general) return h("div", { class: "of" }, `of ${n(read)} reviews read praise it`, h("span", null, rest));
  // Say exactly what the big number counts: praise for the family, and how many name this dish.
  return h("div", { class: "of" }, `of ${n(read)} reviews read praise the ${d.general.name}`,
    h("span", null, d.fans ? `${n(d.fans)} name this one${d.raves ? `, ${n(d.raves)} of them rave about it` : ""}` : "No one kind stands out by name"));
}

function googleLine(d) {
  if (!d.google) return null;
  return h("p", { class: "google" }, `\u201c${d.google.keyword}\u201d comes up in ${plural(d.google.mentions, "Google review")} overall.`);
}

function pick(a, best = null) {
  const [first, second] = a.dishes;
  const top = best?.dish ?? first;
  const verdict =
    // Moved up by a diet: say where it really stands, and what everyone else orders.
    best && best.index > 0 ? [h("b", null, best.fit.state === "y" ? "The best fit for you." : "Your best bet."), ` Number ${best.index + 1} overall. Most people get the ${lowerFirst(first.name)}.`]
    : a.verdict === "clear" ? [h("b", null, "Clear winner."), second ? " Nothing else comes close." : ""]
    : a.verdict === "close" ? [h("b", null, "Close call"), ` with the ${lowerFirst(second.name)}.`]
    : [h("b", null, "A soft pick."), " Few reviews here name dishes, so take it lightly."];
  const [hero, ...rest] = top.photos;
  return h("section", { class: "pick" },
    h("p", { class: "label" }, "Get the"),
    h("h2", null, top.name),
    h("p", { class: "verdict" }, verdict),
    best && h("p", { class: `fit ${best.fit.state === "y" ? "yes" : ""}` }, best.fit.state === "y" ? `${best.fit.note}.` : `${best.fit.note}. Ask before you order.`),
    hero && h("button", { class: "shot", type: "button", "aria-label": `Photo from a review that mentions ${top.name}`, onclick: () => openViewer(top.photos, 0) }, img(hero.url, 1000, ".shot")),
    h("div", { class: "count" }, h("div", { class: "n" }, n(backers(top))), praise(top, a.reviewsRead)),
    googleLine(top),
    top.why && h("p", { class: "why" }, top.why),
    quoteList(top.quotes, 3),
    photoStrip(rest, top.name),
    top.photos.length ? h("p", { class: "caption" }, "Photos are from reviews that mention it.") : null,
  );
}

function rankRow(d, pos, a, fit = null) {
  const most = a.dishes[0].fans || 1;
  const li = h("li", { class: fit?.state === "n" ? "off" : null });
  const more = h("div", { class: "more", hidden: true });
  const row = h("button", { class: "row", type: "button", "aria-expanded": "false", onclick: () => {
    const open = more.hidden;
    if (open && !more.childNodes.length) {
      more.append(
        d.why ? h("p", { class: "why" }, d.why) : "",
        quoteList(d.quotes, 4),
        d.general ? h("p", { class: "google" }, `${n(d.general.fans)} more ${d.general.fans === 1 ? "review praises" : "reviews praise"} the ${d.general.name} without saying which kind.`) : "",
        googleLine(d) ?? "",
        d.complaints ? h("p", { class: "google" }, `${plural(d.complaints, "review")} didn't like it.`) : "",
        photoStrip(d.photos, d.name) ?? "",
      );
    }
    more.hidden = !open;
    li.classList.toggle("open", open);
    row.setAttribute("aria-expanded", String(open));
  } },
    h("span", { class: "pos" }, pos),
    h("span", { class: "txt" },
      h("span", { class: "name" }, d.name),
      fit && h("span", { class: `fitnote ${fit.state === "y" ? "yes" : ""}` }, fit.note),
      h("span", { class: "stat" }, h("b", null, n(d.fans)), h("span", { class: "meter", "aria-hidden": "true" }, h("i", { style: `width:${Math.max(6, (d.fans / most) * 100)}%` })), d.fans === 1 ? "praises it" : "praise it"),
      d.quotes[0] && h("span", { class: "peek" }, `\u201c${d.quotes[0].text}\u201d`),
    ),
    d.photos[0] && img(d.photos[0].url, 180),
  );
  row.querySelector("img")?.classList.add("thumb");
  li.append(row, more);
  return li;
}

function forTwo(t) {
  const the = (s) => `the ${lowerFirst(s)}`;
  const parts = [];
  if (t.start) parts.push(`start with ${the(t.start)}`);
  if (t.mains.length === 2) parts.push(`split ${the(t.mains[0])} and ${the(t.mains[1])}`);
  else if (t.mains.length === 1) parts.push(`share ${the(t.mains[0])}`);
  if (t.finish) parts.push(`finish with ${the(t.finish)}`);
  const text = parts.length > 2 ? `${parts.slice(0, -1).join(", ")}, and ${parts.at(-1)}` : parts.join(" and ");
  return text[0].toUpperCase() + text.slice(1) + ".";
}

/** Straight-line metres between two points. */
function metresBetween(a, b) {
  const rad = Math.PI / 180;
  const x = (b.lng - a.lng) * rad * Math.cos(((a.lat + b.lat) / 2) * rad);
  const y = (b.lat - a.lat) * rad;
  return Math.sqrt(x * x + y * y) * 6371000;
}

/**
 * Rough times from the pin you left on the map. Streets aren't straight, so the distance is padded:
 * walking at 80 m a minute, driving at city speed with two minutes to park.
 */
function gettingThere(place) {
  let pin = null;
  try {
    pin = JSON.parse(sessionStorage.getItem("cw:near"));
  } catch {
    // no map visit this session
  }
  if (!pin || typeof pin.lat !== "number" || typeof place?.lat !== "number") return null;
  const m = metresBetween(pin, place);
  if (m > 30000) return null;
  const walk = Math.max(1, Math.round((m * 1.3) / 80));
  const drive = Math.round((m * 1.4) / 400) + 2;
  if (walk <= 12) return `About a ${walk} minute walk`;
  return walk <= 45 ? `About a ${walk} minute walk, or ${drive} by car` : `About ${drive} minutes by car`;
}

/** What reviewers told Google about their visit: scores, what they spent, how loud it was. Plus today's hours. */
function thePlace(more, place) {
  const f = more?.facts;
  if (!f) return null;
  const scores = [["Food", f.food], ["Service", f.service], ["Atmosphere", f.atmosphere]].filter(([, s]) => s);
  const of = (m) => h("span", null, `${n(m.n)} of ${n(m.of)}`);
  const hours = more.hours;
  const far = gettingThere(more.spot ?? place);
  const dogs = f.dogs ?? { yes: 0, no: 0 };
  const asked = scores.length > 0 || !!(f.spend || f.noise || f.wait || f.parking || f.meal || f.booking);
  const worth = f.worth ?? { yes: 0, no: 0 };
  const worthText = [
    worth.yes > 0 && `${n(worth.yes)} say good value or big portions`,
    worth.no > 0 && `${n(worth.no)} say pricey or small portions`,
  ].filter(Boolean).join(", ");
  const rows = [
    far && ["How far", `${far} from your pin`, null],
    hours && ["Today", `${hours.open === false ? "Closed right now. " : hours.open ? "Open now. " : ""}${hours.today}`, null],
    f.spend && ["Price", `${f.spend.label} a head${more.usuals ? `, ${more.usuals} ${more.usuals === 1 ? "usual" : "usuals"}` : ""}`, h("span", null, plural(f.spend.n, "answer"))],
    worth.yes + worth.no >= 4 && ["Worth it?", worthText, h("span", null, "in reviews")],
    f.noise && ["Noise", f.noise.answer, of(f.noise)],
    f.wait && ["Wait", f.wait.answer, of(f.wait)],
    f.booking && ["Booking", f.booking.answer, of(f.booking)],
    // Only when reviewers bring it up. Most places get no row at all, which isn't a no.
    dogs.no >= 2 && dogs.no >= dogs.yes ? ["Dogs", "Not allowed, reviewers say", h("span", null, plural(dogs.no, "review"))]
      : dogs.yes >= 2 && ["Dogs", "Welcome, reviewers say", h("span", null, plural(dogs.yes, "review"))],
    f.patio >= 2 && ["Outside", "Outdoor seating", h("span", null, `${n(f.patio)} mention it`)],
    f.parking && ["Parking", f.parking.answer, of(f.parking)],
    f.meal && ["Mostly", f.meal.answer, of(f.meal)],
  ].filter(Boolean);
  if (!scores.length && !rows.length) return null;
  const u = more.usual;
  return h("section", null,
    h("h2", { class: "label" }, "The place"),
    scores.length > 0 && h("div", { class: "scores" }, scores.map(([name, s]) => h("div", null, h("b", null, s.avg.toFixed(1)), name))),
    rows.length > 0 && h("dl", { class: "facts" }, rows.map(([k, v, count]) => [h("dt", null, k), h("dd", null, v, count)])),
    (asked || far) && h("p", { class: "fine" },
      asked ? "Counts are from what reviewers answered when Google asked about their visit." : "",
      far ? " Times are a guess from the distance. Directions, up top, has the real route." : "",
      more.usuals && u ? ` One usual is what a meal for one typically costs within ${u.km ?? 2} km of here: about ${u.currency}${n(Math.round(u.amount))}, going by ${plural(u.places, "place")} read so far.` : "",
    ),
  );
}

function showAnalysis(a, canRefresh = false, more = null) {
  const place = a.place;
  const top = a.dishes[0];
  document.title = top ? `At ${place.name}, get the ${lowerFirst(top.name)} · Chews Wisely` : `${place.name} · Chews Wisely`;
  if (!a.sample) remember(place, top?.name);

  const refresh = canRefresh
    ? h("span", null, " These reviews were read a while ago. ", h("button", { type: "button", onclick: () => read(place, false, view) }, "Read them again"), ".")
    : null;

  // With a diet on, the pick is the best dish that fits it, and the rest say how they sit.
  const diets = myDiet();
  const best = diets.length && top ? bestFit(a.dishes, diets) : null;
  const shown = best?.dish ?? top;
  const others = a.dishes.map((d, i) => ({ d, pos: i + 1 })).filter((x) => x.d !== shown);
  const fitsTwo = !diets.length || (a.forTwo && [a.forTwo.start, ...a.forTwo.mains, a.forTwo.finish].filter(Boolean).every((name) => {
    const d = a.dishes.find((x) => x.name === name);
    return d && fitOf(d, diets).state !== "n";
  }));
  const talk = diets.map((d) => ({ d, said: a.dietTalk?.[d.id] })).filter((x) => x.said);

  paint(
    topBar(place, a),
    placeHead(place, a.sample ? h("p", { class: "flag" }, "This is a made-up restaurant, here to show what a real answer looks like. Real ones come with reviewers' photos.") : null),
    top && dietPicker(() => showAnalysis(a, canRefresh, more)),
    diets.length > 0 && top && !best && h("p", { class: "note" }, h("strong", null, `Nothing reviewers talk about here fits ${diets.length > 1 ? "your diet" : `a ${dietWords(diets)} diet`}. `), "This is what everyone else orders."),
    top
      ? pick(a, best)
      : h("p", { class: "note" }, h("strong", null, "No clear dish here. "), `We read ${plural(a.reviewsRead, "review")} and people mostly talk about the place, not what they ate.`),
    others.length > 0 && h("section", null,
      h("h2", { class: "label" }, best?.index > 0 ? "Everything else, in order" : "Then, in order"),
      h("ol", { class: "rank" }, others.map(({ d, pos }) => rankRow(d, pos, a, diets.length ? fitOf(d, diets) : null))),
      diets.length > 0 && h("p", { class: "fine" }, DIET_WARNING, a.diets === "names" || !a.diets ? " For this place they go by the names alone so far, which is why so many read as can't tell." : ""),
    ),
    diets.length > 0 && top && h("section", null,
      h("h2", { class: "label" }, "What reviewers say"),
      talk.length
        ? talk.map(({ d, said }) => [
            h("p", { class: "said" }, `${plural(said.n, "review")} ${said.n === 1 ? "brings" : "bring"} up ${d.talk}.`),
            said.quotes.length > 0 && h("ul", { class: "quotes" }, said.quotes.map((q) => h("li", null, h("blockquote", null, `\u201c${q}\u201d`)))),
          ])
        : h("p", { class: "said" }, `None of the ${n(a.reviewsRead)} reviews read here ${diets.length > 1 ? "bring up any of your diets" : `bring up ${diets[0].talk}`}.`),
    ),
    a.forTwo && fitsTwo && h("section", null, h("h2", { class: "label" }, "Order for two"), h("p", { class: "two" }, forTwo(a.forTwo))),
    a.skip.length > 0 && h("section", { class: "bad" }, h("h2", { class: "label" }, "Skip"),
      h("ul", { class: "skip" }, a.skip.map((d) =>
        h("li", null,
          h("span", { class: "name" }, d.name),
          h("span", { class: "stat" }, `${plural(d.complaints, "complaint")}${d.fans ? `, ${plural(d.fans, "fan")}` : ""}`),
          d.quotes[0] && h("p", null, `\u201c${d.quotes[0].text}\u201d`),
        ),
      )),
    ),
    a.tips.length > 0 && h("section", null, h("h2", { class: "label" }, "Know before you go"),
      h("ul", { class: "tips" }, a.tips.map((t) => h("li", null, t.text, t.count > 1 && h("span", null, plural(t.count, "review"))))),
    ),
    thePlace(more, place),
    !top && a.photos.length > 0 && h("section", null, h("h2", { class: "label" }, "From reviewers"), photoStrip(a.photos, place.name)),
    h("p", { class: "method" },
      `Based on ${plural(a.reviewsRead, "Google review")}, the most relevant and the newest`,
      a.newest ? ` (latest from ${monthYear(a.newest)})` : "",
      `, read on ${dayMonth(a.createdAt)}.`,
      place.reviews && place.reviews > a.reviewsRead ? ` The place has ${n(place.reviews)}, so the counts are a sample.` : "",
      " An AI notes which dishes each review talks about, plain counting does the rest, and the quotes and photos are the reviewers' own.",
      refresh,
    ),
  );
}

// ---------- Photo viewer

let viewer = null;

function closeViewer() {
  viewer?.remove();
  viewer = null;
  document.body.style.overflow = "";
}

function openViewer(photos, start) {
  closeViewer();
  let i = start;
  const pic = h("img", { alt: "", referrerpolicy: "no-referrer" });
  const prev = h("button", { type: "button", onclick: (e) => (e.stopPropagation(), show(i - 1)) }, "‹ Prev");
  const next = h("button", { type: "button", onclick: (e) => (e.stopPropagation(), show(i + 1)) }, "Next ›");
  const source = h("a", { target: "_blank", rel: "noopener", onclick: (e) => e.stopPropagation() }, "The review");
  function show(to) {
    i = Math.max(0, Math.min(photos.length - 1, to));
    pic.src = sized(photos[i].url, 1400);
    prev.disabled = i === 0;
    next.disabled = i === photos.length - 1;
    source.hidden = !photos[i].link;
    if (photos[i].link) source.href = photos[i].link;
  }
  viewer = h("div", { class: "viewer", role: "dialog", "aria-modal": "true", "aria-label": "Photo", onclick: closeViewer },
    h("button", { class: "x", type: "button" }, "Close"),
    pic,
    h("div", { class: "bar" }, photos.length > 1 && prev, source, photos.length > 1 && next),
  );
  document.body.append(viewer);
  document.body.style.overflow = "hidden";
  show(start);
}

addEventListener("keydown", (e) => {
  if (!viewer) return;
  if (e.key === "Escape") closeViewer();
  if (e.key === "ArrowLeft") viewer.querySelector(".bar button:first-child")?.click();
  if (e.key === "ArrowRight") viewer.querySelector(".bar button:last-child")?.click();
});

route();
