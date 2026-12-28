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

/** A small square photo for a row in a list. If the photo is gone the grey square stays, so the rows still line up. */
function thumb(url) {
  const blank = () => h("div", { class: "thumb" });
  if (!url) return blank();
  const el = h("img", { class: "thumb", src: sized(url, 160), alt: "", loading: "lazy", decoding: "async", referrerpolicy: "no-referrer" });
  el.addEventListener("error", () => el.replaceWith(blank()));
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

/** What a list needs to show a place again later: who it is, and its dishes with their diet notes. */
function entryOf(place, a = null) {
  const dishes = a ? rivals(a).slice(0, 8).map((d) => ({ name: d.name, fits: d.fits })) : [];
  return { cid: place.cid, slug: place.slug ?? slugOf(place), name: place.name, address: place.address, type: place.type ?? null, thumbnail: place.thumbnail, topDish: a?.dishes[0]?.name ?? null, dishes };
}

function remember(place, a) {
  const entry = entryOf(place, a);
  store.set("cw:recent", [entry, ...store.get("cw:recent", []).filter((p) => p.cid !== place.cid)].slice(0, 6));
  // A saved place keeps up with its latest read.
  const saved = store.get("cw:saved", []);
  if (saved.some((p) => p.cid === place.cid)) store.set("cw:saved", saved.map((p) => (p.cid === place.cid ? entry : p)));
}

// Places you want to try. A list on this phone, no account behind it.
const isSaved = (cid) => store.get("cw:saved", []).some((p) => p.cid === cid);
function toggleSaved(entry) {
  const saved = store.get("cw:saved", []);
  const had = saved.some((p) => p.cid === entry.cid);
  store.set("cw:saved", had ? saved.filter((p) => p.cid !== entry.cid) : [entry, ...saved].slice(0, 40));
  return !had;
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

/** The mark beside a diet note: a dot for fits, a cross for doesn't, a ring for can't tell. */
const FIT_CLASS = { y: "yes", n: "no", "?": "maybe" };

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
    h("p", { class: "fine" }, "Kept on this device, nowhere else. With a diet on, every dish gets a mark for whether it fits, and the pick becomes the best one that does."),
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
// The server writes a read place's answer into the page, for search engines and for the moment
// before this script runs. True until the first page is drawn over it.
let served = app.childElementCount > 0;

// Going back to a list should put you where you left it. The browser can't do that by itself here:
// when it tries, the list hasn't been fetched yet and the page is too short to scroll. So every step
// in the history gets a name, how far down its page was is kept under that name, and `settle`
// scrolls back there once the page has been drawn again.
if ("scrollRestoration" in history) history.scrollRestoration = "manual";
const newStep = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
let step = history.state?.step;
if (!step) history.replaceState({ step: (step = newStep()) }, "");
let depths = {};
try {
  depths = JSON.parse(sessionStorage.getItem("cw:depths")) ?? {};
} catch {
  // nothing kept: every page starts at the top
}
let wanted = null; // how far down to go, once the page is tall enough
let held = false; // the page is being kept tall, so it can sit at that depth while the rest arrives
let giveUp = 0;

/** Notes how far down this page is, before leaving it. */
function leave() {
  depths[step] = Math.round(scrollY);
  const names = Object.keys(depths);
  for (const old of names.slice(0, Math.max(0, names.length - 40))) delete depths[old];
  try {
    sessionStorage.setItem("cw:depths", JSON.stringify(depths));
  } catch {
    // private mode: going back starts at the top, as it used to
  }
}

/** Says where the page being opened should end up: `depth` down, or the top for a page that's new. */
function arrive(depth = 0) {
  clearTimeout(giveUp);
  app.style.minHeight = "";
  held = false;
  wanted = depth > 0 ? depth : null;
  if (!wanted) return;
  // Hold the page open at that depth straight away, so it doesn't flash the top first.
  app.style.minHeight = `${wanted + innerHeight}px`;
  scrollTo(0, wanted);
  held = true;
  giveUp = setTimeout(settle, 5000);
}

/** Every page calls this once it has drawn. `last` is false when more is still on its way. */
function settle(last = true) {
  if (wanted === null) return;
  // Scrolled somewhere else while waiting: leave them be.
  const moved = held && Math.abs(scrollY - wanted) > 4;
  const at = moved ? scrollY : wanted;
  app.style.minHeight = "";
  const room = document.documentElement.scrollHeight - innerHeight;
  if (room < at && !last && !moved) {
    app.style.minHeight = `${wanted + innerHeight}px`;
    scrollTo(0, wanted);
    return;
  }
  scrollTo(0, Math.max(0, Math.min(at, room)));
  wanted = null;
  held = false;
  clearTimeout(giveUp);
}

function go(url, replace = false) {
  dietOpen = false;
  if (replace) history.replaceState({ step }, "", url);
  else {
    leave();
    history.pushState({ step: (step = newStep()) }, "", url);
  }
  arrive();
  route();
  scrollTo(0, 0);
}

function route() {
  view++;
  closeViewer();
  leaveMap?.();
  leaveMap = null;
  const m = location.pathname.match(/^\/r\/([^/]+)\/?$/);
  const drawn = served;
  served = false;
  if (m) showPlace(decodeURIComponent(m[1]), drawn);
  else if (/^\/near\/?$/.test(location.pathname)) showNear();
  else showHome(new URLSearchParams(location.search).get("q") ?? "");
}

addEventListener("popstate", (e) => {
  leave();
  step = e.state?.step;
  if (!step) history.replaceState({ step: (step = newStep()) }, "");
  arrive(depths[step]);
  route();
});
// A reload, or coming back from another site, lands on a page that already has a depth.
addEventListener("pagehide", leave);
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

/** The town out of a street address: "374 Elgin St, Ottawa, ON K2P 1N1, Canada" is Ottawa. */
function cityOf(address) {
  const parts = (address ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  if (parts.length < 2) return null;
  // Find the part with the postcode in it. The town is in there too ("Sydney NSW 2000"), or just before ("Ottawa, ON K2P 1N1").
  const i = parts.findLastIndex((x, k) => k > 0 && /\d/.test(x));
  if (i < 0) return parts[1];
  const left = parts[i].split(/\s+/).filter((w) => !/\d/.test(w) && !/^[A-Z]{1,3}$/.test(w)).join(" ");
  return left || (i > 1 ? parts[i - 1] : null);
}

/** "Get the …" for a list row. With a diet on, it's the most praised dish that fits, same as on the place's own page. */
function getLine(p) {
  const diets = myDiet();
  if (diets.length && p.dishes?.length) {
    const best = bestFit(p.dishes, diets);
    if (!best) return h("div", { class: "nofit" }, "Nothing praised here fits your diet");
    return h("div", { class: "get" }, `Get the ${lowerFirst(best.dish.name)}`, best.fit.state !== "y" && h("span", null, " (can't tell if it fits)"));
  }
  return p.topDish && h("div", { class: "get" }, `Get the ${lowerFirst(p.topDish)}`);
}

/** One row in a list of places. `lead` goes first on the second line, for whatever the list is sorted by. */
const placeRow = (p, lead) =>
  h("li", { "data-cid": p.cid },
    h("a", { href: `/r/${p.slug}`, "data-link": true, onclick: () => carry(p) },
      thumb(p.thumbnail),
      h("div", { class: "txt" },
        h("div", { class: "name" }, p.name),
        h("div", { class: "where" }, (
          // On the map the address is no help, you can see where it is. The rating and the kind of place say more.
          p.walk ? [lead, rated(p), p.type, lead ? null : p.spend]
          // A place you've already been to the page of: what it is and which town is enough.
          : p.brief ? [p.type, cityOf(p.address) ?? p.address]
          // Search results keep the whole address, to tell two branches apart.
          : [p.address, stars(p)]
        ).filter(Boolean).join(" · ")),
        p.closed ? h("div", { class: "shut" }, "Temporarily closed") : p.open === false && h("div", { class: "shut" }, "Closed right now"),
        getLine(p),
      ),
      p.walk ? h("span", { class: "walk" }, `${p.walk} min`) : h("span", { class: "chev", "aria-hidden": "true" }, "›"),
    ),
  );

const placeList = (places, lead = () => null) => h("ul", { class: "places" }, places.map((p) => placeRow(p, lead(p))));

/** The words of a name with accents, capitals and dots taken off, the same way the server does it. */
const nameWords = (s) => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);

async function showHome(q) {
  const me = view;
  document.title = q ? `${q} · Chews Wisely` : "Chews Wisely: know what to get before you sit down";
  const params = new URLSearchParams(location.search);
  // Long enough for a link out of Google Maps, which can be pasted in place of a name.
  const input = h("input", {
    type: "search", name: "q", value: q, placeholder: "Name, or a Google Maps link", "aria-label": "Restaurant name, or a Google Maps link",
    autocomplete: "off", autocapitalize: "words", enterkeyhint: "search", spellcheck: "false", required: true, minlength: 2, maxlength: 2000,
  });
  const results = h("div", { "aria-live": "polite" });
  const under = h("p", { class: "under" });
  const form = h("form", { class: "search", role: "search", onsubmit: (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (isLink(text)) openLink(text, under, me);
    else if (text.length >= 2) go(`/?q=${encodeURIComponent(text.slice(0, 80))}`);
  } }, input, h("button", { type: "submit" }, "Find"));
  // A pasted link can only mean one thing, so it doesn't wait for the button.
  input.addEventListener("paste", (e) => {
    const text = e.clipboardData?.getData("text") ?? "";
    if (isLink(text)) openLink(text, under, me);
  });

  const brief = (list) => list.map((p) => ({ ...p, brief: true }));
  const yours = () => {
    const saved = store.get("cw:saved", []);
    return { saved, looked: store.get("cw:recent", []).filter((p) => !saved.some((x) => x.cid === p.cid)) };
  };

  // As you type: places already read whose name matches. They open at once and cost nothing, so
  // they are offered before the search, which has to ask Google.
  const hints = h("div", { class: "hints", "aria-live": "polite" });
  let turn = 0;
  let timer = 0;
  const drawHints = (list) => hints.replaceChildren(...(list.length ? [h("h2", { class: "label" }, "Already read"), placeList(brief(list.slice(0, 5)))] : []));
  const hint = async () => {
    const mine = ++turn;
    const text = input.value.trim();
    const typed = nameWords(text);
    // Nothing to go on yet, or it's the search already on screen, or it's a link and not a name.
    if (typed.join("").length < 2 || text === q || isLink(text)) return drawHints([]);
    // Your own places are on the phone, so they show without waiting for the server.
    const { saved, looked } = yours();
    const own = [...saved, ...looked].filter((p) => typed.every((w) => nameWords(p.name).join(" ").includes(w)));
    if (own.length) drawHints(own);
    const { ok, data } = await api(`/api/suggest?${withSpot({ q: text }, 7 * 86_400_000)}`);
    if (mine !== turn || me !== view) return;
    const others = ok ? (data.places ?? []).filter((p) => !own.some((x) => x.cid === p.cid)) : [];
    drawHints([...own, ...others]);
  };
  input.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(hint, 160);
  });

  // The pitch is for a first visit. Someone with places of their own is here for those, and a
  // search is here for its results: neither should have to scroll past it.
  const { saved, looked } = yours();
  const known = saved.length + looked.length > 0;
  paint(
    h("header", { class: "top" }, brand()),
    !q && h("div", { class: known ? "hero brief" : "hero" },
      h("h1", null, "Know what to get before you sit down."),
      !known && h("p", null, "Pick a restaurant off the map, type its name, or paste its link from Google Maps. It reads the Google reviews and tells you which dish people keep ordering, and how many of them said so."),
    ),
    // The map comes first: most of the time you're standing outside somewhere, deciding.
    !q && h("a", { class: "nearby", href: "/near", "data-link": true }, "Places near me"),
    form,
    hints,
    !q && dietPicker(() => showHome(q)),
    under, results,
  );

  if (q) {
    await search(q, results, under, me, { at: params.get("at"), pick: params.get("pick") });
    return;
  }
  // Sent here from another app's Share button, once this is on the home screen. Maps sends the
  // place's name and its link as one piece of text.
  const shared = ["url", "text", "title"].map((k) => params.get(k)).filter(Boolean).join(" ").trim();
  if (shared) {
    history.replaceState(history.state, "", "/");
    if (isLink(shared)) openLink(shared, under, me);
    else return go(`/?q=${encodeURIComponent(shared.slice(0, 80))}`, true);
  }
  if (matchMedia("(pointer: fine)").matches) input.focus({ preventScroll: true });

  const section = (title, list) => list.length > 0 && h("section", null, h("h2", { class: "label" }, title), placeList(brief(list)));
  // Your own two lists come off the phone, so they are on screen before the server says anything.
  const local = h("div");
  results.append(local);
  const drawLocal = () => {
    const { saved, looked } = yours();
    local.replaceChildren(...[section("Saved to try", saved), section("You looked up", looked)].filter(Boolean));
    return [...saved, ...looked];
  };
  let have = drawLocal();
  settle(false);

  // What other people have had read, but only close to you: a ramen shop in another country is no use.
  // Uses the last spot the map had for you if there is one, or else a rough guess from the connection.
  const ask = new URLSearchParams(withSpot({}, 7 * 86_400_000));
  if (have.length) ask.set("cids", have.map((p) => p.cid).join(","));
  const { ok, data } = await api(`/api/recent?${ask}`);
  if (me !== view) return;
  // A place may have been read again since this phone last saw it. Its pick and diet notes are brought up to date.
  if (ok && data.known && Object.keys(data.known).length) {
    const fresh = (p) => (data.known[p.cid] ? { ...p, ...data.known[p.cid] } : p);
    for (const key of ["cw:saved", "cw:recent"]) store.set(key, store.get(key, []).map(fresh));
    have = drawLocal();
  }
  const others = ok ? (data.places ?? []).filter((p) => !have.some((m) => m.cid === p.cid)) : [];
  if (others.length) results.append(section("Read near you", others));
  if (ok && data.searchOn === false) {
    under.replaceChildren("Search isn't switched on yet. ", h("a", { href: "/r/sample", "data-link": true }, "See an example"), " of what you'll get.");
  }
  results.append(
    h("p", { class: "how" },
      "How it works: we read about a hundred of a place's Google reviews (the most relevant and the newest), note every dish each reviewer talks about and how they felt, then count. Quotes and photos are the reviewers' own. ",
      h("a", { href: "/r/sample", "data-link": true }, "See an example"), ".",
    ),
  );
  settle();
}

/** A query string, with the last spot the map had for you added if it isn't too old to mean anything. */
function withSpot(params, fresh) {
  const out = new URLSearchParams(params);
  const spot = store.get("cw:spot", null);
  if (spot && Date.now() - spot.at < fresh) {
    out.set("lat", spot.lat);
    out.set("lng", spot.lng);
  }
  return out;
}

// What searches found this visit. Going back to a list of results shows it at once, then checks it is still right.
const found = new Map();

/** Does this text have a web address in it? Then it isn't a name. The server says whether it's one from Google Maps. */
const isLink = (text) => /https?:\/\/\S|(?:^|\s)(?:maps\.app\.goo\.gl|goo\.gl\/maps|(?:www\.|maps\.)?google\.[a-z.]+\/maps)/i.test(text);

/**
 * Opens the place a Google Maps link is for. One we know opens at once. One we don't is searched
 * for by the name and spot in the link, and `search` opens it when it turns up.
 */
async function openLink(text, under, me) {
  under.replaceChildren("Opening that link…");
  const { ok, data } = await api("/api/link", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) });
  if (me !== view) return;
  if (!ok) return under.replaceChildren(data.message ?? "Couldn't open that link. Type the restaurant's name instead.");
  if (data.slug) return go(`/r/${data.slug}`);
  const to = new URLSearchParams({ q: data.q });
  if (data.at) to.set("at", data.at);
  if (data.cid) to.set("pick", data.cid);
  go(`/?${to}`);
}

/**
 * `from` is set when the search came out of a link: `at` is where the link says the place is, which
 * beats where the visitor is, and `pick` is the place it meant, opened without asking "Which one?".
 */
async function search(q, results, under, me, from = {}) {
  const [lat, lng] = /^-?\d+(\.\d+)?,-?\d+(\.\d+)?$/.test(from.at ?? "") ? from.at.split(",") : [];
  const ask = `/api/search?${lat ? new URLSearchParams({ q, lat, lng }) : withSpot({ q }, 6 * 3600_000)}`;
  const draw = ({ ok, status, data }) => {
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
  };
  if (found.has(ask)) {
    draw(found.get(ask));
    settle();
  } else results.replaceChildren(h("p", { class: "note" }, "Looking…"));
  const answer = await api(ask);
  if (me !== view) return;
  // A failed check doesn't wipe a list that is already on screen.
  if (answer.ok) found.set(ask, answer);
  // The place the link was for is among them: that's the answer, so the list is skipped. It takes
  // the list's place in the history, so Back doesn't land on a page that jumps forward again.
  const meant = answer.ok && from.pick ? (answer.data.places ?? []).find((p) => p.cid === from.pick) : null;
  if (meant) {
    carry(meant);
    return go(`/r/${meant.slug}`, true);
  }
  if (answer.ok || !found.has(ask)) draw(answer);
  settle();
}

function nearMe(q) {
  if (!navigator.geolocation) return toast("This browser can't share a location.");
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      store.set("cw:spot", { lat: pos.coords.latitude.toFixed(3), lng: pos.coords.longitude.toFixed(3), at: Date.now() });
      // A search that came from a link looks where the link said. Asking for "near me" lets go of that.
      if (new URLSearchParams(location.search).has("at")) go(`/?q=${encodeURIComponent(q)}`, true);
      else route();
    },
    () => toast("Couldn't get your location. Add the city instead."),
    { maximumAge: 600_000, timeout: 8000 },
  );
}

// ---------- Near me: a map with a pin you can move

// The same three rings the server knows: minutes on foot, and how far that is in a straight line.
const RINGS = [{ minutes: 5, metres: 300 }, { minutes: 10, metres: 600 }, { minutes: 20, metres: 1200 }, { minutes: 40, metres: 2450 }];
// The folder is named for the version, so browsers can keep these files for good.
const MAP_FILES = "/static/vendor/maplibre-6.23.1";
const AROUND_THE_WORLD = 40_075_016.686; // metres, at the equator

// The ways to order what's inside the ring. `needs` says the order only means something for places that have been read.
/**
 * A place's price against a typical meal for one at the places read nearby, in words.
 * `x` is one divided by the other: 0.7 is cheap for the area, 1.8 is a splurge.
 */
const priceWord = (x) => (!x ? null : x <= 0.8 ? "cheaper than most nearby" : x >= 1.25 ? "pricier than most nearby" : "about average for here");
const SORTS = [
  { id: "closest", name: "Closest", by: (a, b) => a.metres - b.metres },
  { id: "overall", name: "Best overall", hint: "Stars, weighed by how many people gave them.", by: (a, b) => (b.overall ?? 0) - (a.overall ?? 0) },
  { id: "value", name: "Best value", hint: "Good food for less than is usual around here.", needs: (p) => p.value !== null, by: (a, b) => b.value - a.value, lead: (p) => (p.value !== null ? [p.spend, priceWord(p.usuals)].filter(Boolean).join(", ") : null) },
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
let lastNear = null; // the last list the map showed and where, so coming back to it doesn't start from nothing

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
  let openOnly = !!back?.openOnly;
  let shown = null; // the last answer from the server, so changing the order doesn't ask again

  const canvas = h("div", { class: "canvas" });
  const ringEl = h("div", { class: "ring" });
  const pin = h("div", { class: "pin" });
  const here = h("button", { class: "here", type: "button" }, "My location");
  // The place whose dot was tapped, as a row you can read and open without leaving the map.
  const card = h("div", { class: "card", hidden: true });
  // What a green dot means. Only there while the map has one.
  const legend = h("p", { class: "legend", hidden: true }, "Already read");
  const box = h("div", { class: "mapbox" }, canvas, ringEl, pin, here, legend, card);
  const reach = h("p", { class: "reach" });
  const order = h("select", { "aria-label": "Sort by", onchange: () => {
    sort = SORTS.find((s) => s.id === order.value) ?? SORTS[0];
    remember();
    if (shown) draw(shown);
  } });
  const options = () => order.replaceChildren(...SORTS.filter((s) => !s.diet || diets.length).map((s) => h("option", { value: s.id, selected: s === sort }, s.name)));
  options();
  // Hides what's shut. A place with no hours on Google stays, since nobody knows either way.
  const openNow = h("button", { type: "button", "aria-pressed": String(openOnly), onclick: () => {
    openOnly = !openOnly;
    openNow.setAttribute("aria-pressed", String(openOnly));
    remember();
    if (shown) draw(shown);
  } }, "Open now");
  const sorting = h("p", { class: "sorting" }, "Sorted by ", order, openNow);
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
    return settle();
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
    return settle();
  }
  leaveMap = () => map.remove();

  const markers = new Map(); // cid -> { marker, el }
  let inRing = []; // the places on the map right now
  let chosen = null;
  let asked = 0;
  let lookOnArrival = false; // the first time we land on where you really are, look without being asked
  let you = null;

  const choose = (cid) => {
    const p = inRing.find((x) => x.cid === cid);
    chosen = p ? cid : null;
    for (const [id, m] of markers) m.el.classList.toggle("on", id === chosen);
    for (const li of results.querySelectorAll("li[data-cid]")) li.classList.toggle("on", li.dataset.cid === chosen);
    card.hidden = !p;
    card.replaceChildren(...(p ? [placeList([p], sort.lead)] : []));
    placeCard();
  };

  // The card lies along the bottom of the map, unless that is where its dot is.
  const placeCard = () => {
    const m = markers.get(chosen);
    if (m) card.classList.toggle("high", map.project(m.marker.getLngLat()).y > box.clientHeight - 150);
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
      " min walk",
      // Past twenty minutes most people drive, so say what that comes to.
      ring.minutes > 20 ? h("span", { class: "car" }, `About ${Math.round((ring.metres * 1.4) / 400) + 2} min by car.`) : "",
    );
  };

  function draw(data, problem) {
    const everyone = data?.places ?? [];
    const places = openOnly ? everyone.filter((p) => p.open !== false && !p.closed) : everyone;
    // Dots: keep the ones still in the ring, so they don't blink every time the map moves.
    const keep = new Set(places.map((p) => p.cid));
    for (const [cid, m] of markers) {
      if (!keep.has(cid)) {
        m.marker.remove();
        markers.delete(cid);
      }
    }
    for (const p of places) {
      // A dot already on the map turns green if its place has been read since.
      if (markers.has(p.cid)) {
        markers.get(p.cid).el.classList.toggle("read", p.read);
        continue;
      }
      // First tap brings up the place's card, second tap opens it.
      const el = h("a", { class: `dot${p.read ? " read" : ""}`, href: `/r/${p.slug}`, "data-link": true, "aria-label": p.name, onclick: (e) => {
        if (chosen === p.cid) return carry(p);
        e.preventDefault();
        e.stopPropagation();
        choose(p.cid);
      } });
      markers.set(p.cid, { el, marker: new lib.Marker({ element: el }).setLngLat([p.lng, p.lat]).addTo(map) });
    }
    inRing = places;
    legend.hidden = !places.some((p) => p.read);

    const lookButton = (text) => h("button", { class: "look", type: "button", onclick: look }, text);
    const kids = [];
    shown = problem ? null : data;
    if (places.length) kids.push(...listing(places, data));
    if (problem) kids.push(h("p", { class: "note" }, problem));
    else if (everyone.length && !places.length) kids.push(h("p", { class: "note" }, h("strong", null, "Nothing inside the ring is open right now. "), "Try a longer walk, or switch Open now off."));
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
    settle();
  }

  /** The list in the chosen order. Orders that depend on a place having been read say how many have been. */
  function listing(places, data) {
    // What each read place can feed you, if a diet is on.
    for (const p of places) p.fed = diets.length && p.dishes.length ? bestFit(p.dishes, diets) : null;
    const pick = places;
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
          h("li", { "data-cid": d.place.cid },
            h("a", { href: `/r/${d.place.slug}`, "data-link": true, onclick: () => carry(d.place) },
              thumb(d.photo),
              h("div", { class: "txt" },
                h("div", { class: "name" }, d.name),
                h("div", { class: "where" }, `${d.place.name} · ${n(d.backers)} of ${n(d.read)} reviews`),
                d.fit && h("div", { class: `fitnote ${d.fit.state === "y" ? "yes" : ""}` }, d.fit.note),
              ),
              h("span", { class: "walk" }, `${d.place.walk} min`),
            ),
          )));
        out.push(h("section", null, h("p", { class: "hint" }, sort.hint, diets.length ? ` Only ones that could suit a ${dietWords(diets)} diet.` : ""), list));
      }
    } else if (have.length) {
      const hint = sort.diet ? `Places by their most praised dish that suits a ${dietWords(diets)} diet.` : sort.hint;
      out.push(h("section", null, hint && h("p", { class: "hint" }, hint), placeList([...have].sort(sort.by), sort.lead), sort.diet && h("p", { class: "fine" }, DIET_WARNING)));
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
    sessionStorage.setItem("cw:near", JSON.stringify({ lat: Number(at.lat), lng: Number(at.lng), ring: ring.minutes, zoom: map.getZoom(), sort: sort.id, openOnly }));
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
    lastNear = { at: `${at.lat},${at.lng},${ring.minutes}`, data };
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
    lastNear = { at: `${at.lat},${at.lng},${ring.minutes}`, data };
    draw(data);
  }

  let timer = 0;
  map.on("move", sizeRing);
  map.on("movestart", () => pin.classList.add("up"));
  map.on("moveend", () => {
    pin.classList.remove("up");
    placeCard();
    clearTimeout(timer);
    timer = setTimeout(refresh, 250);
  });
  // A tap on the map itself puts the card away.
  map.on("click", (e) => {
    if (!e.originalEvent?.target?.closest?.(".dot")) choose(null);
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
  if (back) {
    // Back from a restaurant: the list as it was, straight away. It is checked again right after.
    const at = spotNow();
    if (lastNear?.at === `${at.lat},${at.lng},${ring.minutes}`) draw(lastNear.data);
    refresh();
  } else {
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

/** "10 PM" or "5:30 PM" from minutes after midnight. Past 1440 is tomorrow morning. */
const clockText = (m) => {
  const t = ((m % 1440) + 1440) % 1440;
  const hr = Math.floor(t / 60);
  return `${hr % 12 || 12}${t % 60 ? `:${String(t % 60).padStart(2, "0")}` : ""} ${hr < 12 ? "AM" : "PM"}`;
};

/** "Open until 10 PM" or "Closed, opens 5 PM", from today's hours and the time at the restaurant. */
function openState(hours) {
  if (!hours) return null;
  if (!hours.spans) return hours.open == null ? null : { open: hours.open, text: hours.open ? "Open now" : "Closed right now" };
  const now = hours.minute;
  const cur = hours.spans.find(([a, b]) => now >= a && now < b);
  if (cur) return { open: true, text: cur[0] === 0 && cur[1] >= 1440 ? "Open 24 hours" : `Open until ${clockText(cur[1])}` };
  const next = hours.spans.filter(([a]) => a > now).sort((x, y) => x[0] - y[0])[0];
  return { open: false, text: next ? `Closed, opens ${clockText(next[0])}` : "Closed for today" };
}

/** Five stars, filled as far as the rating goes. */
const starBar = (rating) => h("span", { class: "stars", "aria-hidden": "true" }, h("i", { style: `width:${Math.max(0, Math.min(5, rating)) * 20}%` }));

function placeHead(place, extra, more = null, a = null) {
  const maps = place.cid && /^[0-9a-f]+$/.test(place.cid) ? `https://maps.google.com/?cid=${BigInt("0x" + place.cid)}` : null;
  const spot = more?.spot ?? place;
  const far = gettingThere(spot);
  const state = openState(more?.hours);
  const farEl = (text) => h("span", { title: "A guess from the distance. Directions has the real route." }, text);
  const stateEl = state && h("span", { class: `state ${state.open ? "open" : "shut"}` }, state.text);
  // The three things you check before setting out: is it any good, how far, is it open.
  const quick = [
    place.rating && h("span", { title: "Rating on Google" }, starBar(place.rating), h("b", null, place.rating.toFixed(1)), place.reviews ? h("span", { class: "n" }, `(${n(place.reviews)})`) : null),
    far && farEl(far),
    stateEl,
  ].filter(Boolean);
  const quickEl = h("p", { class: "quick" }, quick);
  // No pin from the map this visit. The time is slotted in if the browser can say where you are without asking.
  if (!far) fromHere(spot).then((t) => t && quickEl.insertBefore(farEl(t), stateEl || null));
  return h("div", { class: "place" },
    h("h1", null, place.name),
    quickEl,
    (place.type || place.address) && h("p", { class: "meta" }, [place.type, place.address].filter(Boolean).join(" · ")),
    (maps || place.address) && h("p", { class: "go" },
      maps && h("a", { href: maps, target: "_blank", rel: "noopener" }, "Map"),
      place.address && h("a", { href: `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${place.name}, ${place.address}`)}`, target: "_blank", rel: "noopener" }, "Directions"),
      // A list of places to try, kept on this phone. The made-up example has no business being on it.
      maps && !a?.sample && h("button", { type: "button", "aria-pressed": String(isSaved(place.cid)), onclick: (e) => {
        const on = toggleSaved(entryOf(place, a));
        e.currentTarget.setAttribute("aria-pressed", String(on));
        e.currentTarget.textContent = on ? "Saved" : "Save";
        toast(on ? "Saved. It's on the home page." : "Taken off your list.");
      } }, isSaved(place.cid) ? "Saved" : "Save"),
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
  settle();
}

/** Somewhere to go from a page that can't be read today: the places that already have an answer. */
const alreadyRead = () => h("a", { href: "/", "data-link": true }, "See what's been read near you.");

/**
 * What the server sent inside the page for the place in the address bar. A shared link opens on
 * the answer without a second trip to fetch it. Used once: after that the page asks as usual.
 * It also isn't used if the page is an old copy the browser kept, since "open until 10" goes stale.
 */
function sentWithPage(cid) {
  const el = document.getElementById("boot");
  if (!el) return null;
  el.remove();
  try {
    const data = JSON.parse(el.textContent);
    return data?.place?.cid === cid && data.analysis && Math.abs(Date.now() - data.at) < 600_000 ? data : null;
  } catch {
    return null;
  }
}

async function showPlace(slug, drawn = false) {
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
  const sent = sentWithPage(cid);
  if (sent) return showAnalysis(sent.analysis, sent.stale && sent.canRead, sent);
  // What the server drew stays up while we ask: it beats a page that says "Opening…".
  if (!drawn && known) paint(topBar(known), placeHead(known), waiting().el);
  else if (!drawn) paint(topBar({ name: "" }), h("p", { class: "note" }, "Opening…"));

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
  message(place, "That's all for today.", `The free AI that reads the reviews has hit its daily limit. ${when} Places that are already read still open.`, alreadyRead());
}

async function read(place, alreadyRunning, me) {
  document.title = `${place.name} · Chews Wisely`;
  const w = waiting();
  paint(topBar(place), placeHead(place), w.el);
  settle();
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
    return message(place, res.status === 429 ? "Hold on." : "That didn't work.", data.message ?? "Something went wrong.", res.status === 429 ? alreadyRead() : null);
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

/** What kind of thing it is, when it's praised but isn't a dish to build a meal on. */
const KIND = { general: "in general", side: "side", sauce: "sauce", drink: "drink" };

/** The dishes the pick is weighed against. Sides and sauces only count when there is nothing else. */
const rivals = (a) => (a.dishes[0]?.extra ? a.dishes : a.dishes.filter((d) => !d.extra));

function pick(a, best = null) {
  const [first, second] = rivals(a);
  const top = best?.dish ?? first;
  const verdict =
    // Only a side or a sauce fits: say so, or it reads as if that's what the place is known for.
    best?.aside ? [h("b", null, best.fit.state === "y" ? "The best fit for you." : "Your best bet."), ` None of the dishes ahead of it ${best.fit.state === "y" ? "fit" : "could fit"}. Most people get the ${lowerFirst(first.name)}.`]
    // Moved up by a diet: say where it really stands, and what everyone else orders.
    : best && best.index > 0 ? [h("b", null, best.fit.state === "y" ? "The best fit for you." : "Your best bet."), ` Number ${best.index + 1} overall. Most people get the ${lowerFirst(first.name)}.`]
    : a.verdict === "clear" ? [h("b", null, "Clear winner."), second ? " Nothing else comes close." : ""]
    : a.verdict === "close" && second ? [h("b", null, "Close call"), ` with the ${lowerFirst(second.name)}.`]
    : [h("b", null, "A soft pick."), " Few reviews here name dishes, so take it lightly."];
  // Something that isn't a dish got more praise than the pick did. Leaving that out would be a fib.
  const ahead = top === first && !top.extra ? a.dishes.filter((d) => d.extra && backers(d) > backers(top)).sort((x, y) => backers(y) - backers(x))[0] : null;
  const [hero, ...rest] = top.photos;
  return h("section", { class: "pick" },
    h("p", { class: "label" }, "Get the"),
    h("h2", null, top.name),
    h("p", { class: "verdict" }, verdict),
    best && h("p", { class: `fit ${FIT_CLASS[best.fit.state]}` }, best.fit.state === "y" ? `${best.fit.note}.` : `${best.fit.note}. Ask before you order.`),
    hero && h("button", { class: "shot", type: "button", "aria-label": `Photo from a review that mentions ${top.name}`, onclick: () => openViewer(top.photos, 0) }, img(hero.url, 1000, ".shot")),
    h("div", { class: "count" }, h("div", { class: "n" }, n(backers(top))), praise(top, a.reviewsRead)),
    ahead && h("p", { class: "google" }, ahead.extra === "general"
      ? `${plural(backers(ahead), "review")} just ${backers(ahead) === 1 ? "praises" : "praise"} the ${lowerFirst(ahead.name)}, without naming a dish. This is the one named most.`
      : `The ${lowerFirst(ahead.name)} gets more praise (${n(backers(ahead))}), but it's a ${KIND[ahead.extra]}.`),
    googleLine(top),
    top.why && h("p", { class: "why" }, top.why),
    quoteList(top.quotes, 3),
    photoStrip(rest, top.name),
    top.photos.length ? h("p", { class: "caption" }, "Photos are from reviews that mention it.") : null,
  );
}

function rankRow(d, pos, a, fit = null) {
  // The longest bar belongs to whatever got the most praise, which isn't always the pick.
  const most = Math.max(1, ...a.dishes.map((x) => x.fans));
  const li = h("li", { "data-pos": pos });
  const more = h("div", { class: "more", hidden: true });
  const row = h("button", { class: "row", type: "button", "aria-expanded": "false", onclick: () => {
    const open = more.hidden;
    if (open && !more.childNodes.length) {
      more.append(
        d.why ? h("p", { class: "why" }, d.why) : "",
        d.quotes.length ? quoteList(d.quotes, 4) : "",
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
      h("span", { class: "name" }, d.name, d.extra && pos === "" && h("span", { class: "kind" }, KIND[d.extra])),
      fit && h("span", { class: `fitnote ${FIT_CLASS[fit.state]}` }, fit.note),
      h("span", { class: "stat" }, h("b", null, n(d.fans)), h("span", { class: "meter", "aria-hidden": "true" }, h("i", { style: `width:${Math.max(6, (d.fans / most) * 100)}%` })), d.fans === 1 ? "praises it" : "praise it"),
      d.quotes[0] && h("span", { class: "peek" }, `\u201c${d.quotes[0].text}\u201d`),
    ),
    d.photos[0] && img(d.photos[0].url, 180),
  );
  row.querySelector("img")?.classList.add("thumb");
  li.append(row, more);
  return li;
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
  return timesBetween(pin, place);
}

function timesBetween(from, place) {
  const m = metresBetween(from, place);
  if (m > 30000) return null;
  const walk = Math.max(1, Math.round((m * 1.3) / 80));
  const drive = Math.round((m * 1.4) / 400) + 2;
  if (walk <= 12) return `${walk} min walk`;
  return walk <= 45 ? `${walk} min walk, ${drive} by car` : `${drive} min by car`;
}

/**
 * For a place opened without the map, by name or from a link. If the browser already has leave to
 * share where you are, the times come from there. It never asks: a question about your location
 * the moment you open a restaurant's page would be rude.
 */
async function fromHere(place) {
  if (typeof place?.lat !== "number" || !navigator.permissions || !navigator.geolocation) return null;
  try {
    const leave = await navigator.permissions.query({ name: "geolocation" });
    if (leave.state !== "granted") return null;
    const at = await new Promise((ok, no) => navigator.geolocation.getCurrentPosition(ok, no, { maximumAge: 300000, timeout: 6000 }));
    return timesBetween({ lat: at.coords.latitude, lng: at.coords.longitude }, place);
  } catch {
    return null;
  }
}

// ---------- The place, drawn
// Small figures, each one thing: a bar filled to a share, bars that climb to a level, the day with
// the open hours marked. Every one sits beside its number in words, so nothing depends on the drawing.

/** A thin bar filled to a share of its length. Green when more is better, plain when it's only a share. */
const gauge = (share, plain = false) =>
  h("span", { class: plain ? "gauge share" : "gauge", "aria-hidden": "true" }, h("i", { style: `width:${Math.max(0, Math.min(1, share)) * 100}%` }));

/** Bars that climb, filled up to a level: how loud it is, how long the wait, how hard to park. */
const levelBars = (m) =>
  m.steps ? h("span", { class: "level", "aria-hidden": "true" }, Array.from({ length: m.steps }, (_, i) => h("i", { class: i <= m.step ? "on" : null, style: `height:${6 + (i * 10) / Math.max(1, m.steps - 1)}px` }))) : null;

/** Today from midnight to midnight, with the open hours filled in and a tick at the time it is now. */
function dayStrip(hours) {
  if (!hours.spans) return null;
  const at = (m) => (Math.max(0, Math.min(1440, m)) / 1440) * 100;
  return h("span", { class: "day", "aria-hidden": "true" },
    hours.spans.map(([a, b]) => h("i", { style: `left:${at(a)}%;width:${at(b) - at(a)}%` })),
    h("b", { style: `left:${at(hours.minute)}%` }),
  );
}

/** What reviewers said they spent, one column per price bracket, the middle one picked out. */
function spendCols(spend) {
  const dist = spend.dist ?? [];
  if (dist.length < 2) return null;
  const most = Math.max(...dist.map((d) => d.n));
  const mid = spend.at ?? dist.findIndex((d) => d.label === spend.label);
  return h("span", { class: "spend", role: "img", style: `--n:${dist.length}`, "aria-label": dist.map((d) => `${d.label}: ${d.n}`).join(", ") },
    h("span", { class: "cols" }, dist.map((d, i) => h("i", { class: i === mid ? "on" : null, title: `${d.label}: ${plural(d.n, "answer")}`, style: `height:${Math.max(8, (d.n / most) * 100)}%` }))),
    // Only the ends are named. The headline already says which bracket is the middle one.
    dist.length >= 4 && h("span", { class: "ends" }, h("span", null, dist[0].label), h("span", null, dist.at(-1).label)),
  );
}

/** Google's wording, cut down to what fits a small heading. */
const SHORT = [
  [/^reservations? not required/i, "No need to book"], [/^reservations? recommended/i, "Best to book"], [/^reservations? required/i, "Book ahead"],
  [/^plenty/i, "Easy to park"], [/^somewhat/i, "Takes some looking"], [/^difficult/i, "Hard to park"],
];
const short = (answer) => SHORT.find(([re]) => re.test(answer))?.[1] ?? answer.split(",")[0].replace(/ noise$/i, "");

/** What reviewers told Google about their visit: scores, what they spent, how loud it was. Plus today's hours. */
function thePlace(more) {
  const f = more?.facts;
  if (!f) return null;
  const scores = [["Food", f.food], ["Service", f.service], ["Atmosphere", f.atmosphere]].filter(([, s]) => s);
  const of = (m) => `${n(m.n)} of ${n(m.of)}`;
  const hours = more.hours;
  const state = openState(hours);
  const dogs = f.dogs ?? { yes: 0, no: 0 };
  const worth = f.worth ?? { yes: 0, no: 0 };
  const tile = (k, v, fig, c) => h("div", { class: "tile" }, h("span", { class: "k" }, k), h("b", { class: "v" }, v), fig && h("span", { class: "fig" }, fig), c && h("span", { class: "c" }, c));
  const tiles = [
    // Google's own wording goes underneath, unless it would only say the same thing twice.
    hours && tile("Today", state?.text ?? hours.today, dayStrip(hours), state && !/^(closed|open 24 hours)$/i.test(hours.today.trim()) ? hours.today : null),
    f.spend && tile("Price a head", f.spend.label, spendCols(f.spend),
      [plural(f.spend.n, "answer"), priceWord(more.usuals)].filter(Boolean).join(" · ")),
    worth.yes + worth.no >= 4 && tile("Worth it?",
      worth.yes >= worth.no * 2 ? "Good value" : worth.no >= worth.yes * 2 ? "On the pricey side" : "Opinions split",
      h("span", { class: "split", "aria-hidden": "true" }, worth.yes > 0 && h("i", { class: "yes", style: `flex:${worth.yes}` }), worth.no > 0 && h("i", { class: "no", style: `flex:${worth.no}` })),
      h("span", { class: "key" }, h("span", { class: "yes" }, `${n(worth.yes)} good value`), h("span", { class: "no" }, `${n(worth.no)} pricey`))),
    f.noise && tile("Noise", short(f.noise.answer), levelBars(f.noise), of(f.noise)),
    f.wait && tile("Wait", f.wait.answer, levelBars(f.wait), of(f.wait)),
    f.parking && tile("Parking", short(f.parking.answer), levelBars(f.parking), of(f.parking)),
    f.booking && tile("Booking", short(f.booking.answer), gauge(f.booking.n / f.booking.of, true), of(f.booking)),
    f.meal && tile("Mostly", f.meal.answer, gauge(f.meal.n / f.meal.of, true), of(f.meal)),
    // Only when reviewers bring it up. Most places get no tile at all, which isn't a no.
    dogs.no >= 2 && dogs.no >= dogs.yes ? tile("Dogs", "Not allowed", null, plural(dogs.no, "review")) : dogs.yes >= 2 && tile("Dogs", "Welcome", null, plural(dogs.yes, "review")),
    f.patio >= 2 && tile("Outside", "Outdoor seating", null, `${n(f.patio)} mention it`),
  ].filter(Boolean);
  if (!scores.length && !tiles.length) return null;
  const u = more.usual;
  const asked = scores.length > 0 || !!(f.spend || f.noise || f.wait || f.parking || f.meal || f.booking);
  return h("section", null,
    h("h2", { class: "label" }, "The place"),
    scores.length > 0 && h("div", { class: "scores" }, scores.map(([name, sc]) => h("div", null, h("b", null, sc.avg.toFixed(1)), name, gauge(sc.avg / 5)))),
    tiles.length > 0 && h("div", { class: "tiles" }, tiles),
    (asked || (more.usuals && u)) && h("p", { class: "fine" },
      asked ? "From what reviewers told Google about their visit." : "",
      more.usuals && u ? ` A typical meal for one within ${u.km ?? 2} km is about ${u.currency}${n(Math.round(u.amount))}.` : "",
    ),
  );
}

function showAnalysis(a, canRefresh = false, more = null) {
  const place = a.place;
  const top = a.dishes[0];
  document.title = top ? `At ${place.name}, get the ${lowerFirst(top.name)} · Chews Wisely` : `${place.name} · Chews Wisely`;
  if (!a.sample) remember(place, a);

  const refresh = canRefresh
    ? h("span", null, "These reviews were read a while ago. ", h("button", { type: "button", onclick: () => read(place, false, view) }, "Read them again"), ".")
    : null;

  // Dishes are ranked. Sides, sauces, drinks and praise for "the sushi" in general are listed after them.
  const main = top ? rivals(a) : [];
  const aside = a.dishes.filter((d) => !main.includes(d));
  // With a diet on, the pick is the best dish that fits it, and the rest say how they sit.
  const diets = myDiet();
  const fromAside = diets.length && top ? bestFit(aside, diets) : null;
  const best = diets.length && top ? (bestFit(main, diets) ?? (fromAside && { ...fromAside, aside: true })) : null;
  const shown = best?.dish ?? top;
  const others = main.map((d, i) => ({ d, pos: i + 1, fit: diets.length ? fitOf(d, diets) : null })).filter((x) => x.d !== shown);
  // Four more is enough to choose from. With a diet on, anything further down that fits stays in view.
  const early = others.filter((x, i) => i < 4 || x.fit?.state === "y");
  const late = others.filter((x) => !early.includes(x));
  const list = h("ol", { class: "rank" }, early.map((x) => rankRow(x.d, x.pos, a, x.fit)));
  const all = late.length > 0 && h("button", { class: "all", type: "button", onclick: () => {
    list.append(...late.map((x) => rankRow(x.d, x.pos, a, x.fit)));
    // Back in rank order, now that the ones held back are in.
    [...list.children].sort((x, y) => x.dataset.pos - y.dataset.pos).forEach((li) => list.append(li));
    all.remove();
  } }, `Show ${late.length === 1 ? "one more" : `${late.length} more`}`);
  const talk = diets.map((d) => ({ d, said: a.dietTalk?.[d.id] })).filter((x) => x.said);

  paint(
    topBar(place, a),
    placeHead(place, a.sample ? h("p", { class: "flag" }, "This is a made-up restaurant, here to show what a real answer looks like. Real ones come with reviewers' photos.") : null, more, a),
    top && dietPicker(() => showAnalysis(a, canRefresh, more)),
    diets.length > 0 && top && !best && h("p", { class: "note" }, h("strong", null, `Nothing reviewers talk about here fits ${diets.length > 1 ? "your diet" : `a ${dietWords(diets)} diet`}. `), "This is what everyone else orders."),
    top
      ? pick(a, best)
      : h("p", { class: "note" }, h("strong", null, "No clear dish here. "), `We read ${plural(a.reviewsRead, "review")} and people mostly talk about the place, not what they ate.`),
    thePlace(more),
    others.length > 0 && h("section", null,
      h("h2", { class: "label" }, best && (best.aside || best.index > 0) ? "The dishes, in order" : "Then, in order"),
      list, all,
    ),
    aside.some((d) => d !== shown) && h("section", null,
      h("h2", { class: "label" }, "Also praised"),
      h("ol", { class: "rank" }, aside.filter((d) => d !== shown).map((d) => rankRow(d, "", a, diets.length ? fitOf(d, diets) : null))),
    ),
    diets.length > 0 && a.dishes.length > 1 && h("p", { class: "fine" }, DIET_WARNING, a.diets === "names" || !a.diets ? " For this place they go by the names alone so far, which is why so many read as can't tell." : ""),
    diets.length > 0 && top && h("section", null,
      h("h2", { class: "label" }, "What reviewers say"),
      talk.length
        ? talk.map(({ d, said }) => [
            h("p", { class: "said" }, `${plural(said.n, "review")} ${said.n === 1 ? "brings" : "bring"} up ${d.talk}.`),
            said.quotes.length > 0 && h("ul", { class: "quotes" }, said.quotes.map((q) => h("li", null, h("blockquote", null, `\u201c${q}\u201d`)))),
          ])
        : h("p", { class: "said" }, `None of the ${n(a.reviewsRead)} reviews read here ${diets.length > 1 ? "bring up any of your diets" : `bring up ${diets[0].talk}`}.`),
    ),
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
    !top && a.photos.length > 0 && h("section", null, h("h2", { class: "label" }, "From reviewers"), photoStrip(a.photos, place.name)),
    h("div", { class: "method" },
      // How much of the place's reviews this is, drawn, so nobody takes a sample for the whole.
      place.reviews > a.reviewsRead && gauge(a.reviewsRead / place.reviews, true),
      h("p", null,
        place.reviews > a.reviewsRead ? `${n(a.reviewsRead)} of ${n(place.reviews)} Google reviews read` : `${plural(a.reviewsRead, "Google review")} read`,
        a.newest ? ` · newest from ${monthYear(a.newest)}` : "",
        ` · read ${dayMonth(a.createdAt)}`,
      ),
      h("details", null,
        h("summary", null, "How the counting works"),
        h("p", null, "The reviews read are the most relevant and the newest, so the counts are a sample. An AI notes which dishes each review talks about, plain counting does the rest, and the quotes and photos are the reviewers' own."),
      ),
      refresh && h("p", null, refresh),
    ),
  );
  settle();
}

// ---------- Photo viewer

let viewer = null;
let viewerFrom = null; // what was tapped to open it, so the keyboard goes back there on closing

function closeViewer() {
  if (!viewer) return;
  viewer.remove();
  viewer = null;
  document.body.style.overflow = "";
  viewerFrom?.focus?.({ preventScroll: true });
  viewerFrom = null;
}

function openViewer(photos, start) {
  closeViewer();
  viewerFrom = document.activeElement;
  let i = start;
  const pic = h("img", { alt: "", referrerpolicy: "no-referrer" });
  const count = h("span", { class: "nth", "aria-live": "polite" });
  const prev = h("button", { type: "button", onclick: (e) => (e.stopPropagation(), show(i - 1)) }, "‹ Prev");
  const next = h("button", { type: "button", onclick: (e) => (e.stopPropagation(), show(i + 1)) }, "Next ›");
  const source = h("a", { target: "_blank", rel: "noopener", onclick: (e) => e.stopPropagation() }, "The review");
  const shut = h("button", { class: "x", type: "button" }, "Close");
  function show(to) {
    i = Math.max(0, Math.min(photos.length - 1, to));
    pic.src = sized(photos[i].url, 1400);
    prev.disabled = i === 0;
    next.disabled = i === photos.length - 1;
    source.hidden = !photos[i].link;
    if (photos[i].link) source.href = photos[i].link;
    count.textContent = photos.length > 1 ? `${i + 1} of ${photos.length}` : "";
  }
  // A swipe turns to the next photo, as it would in any photo app. The buttons stay for everyone else.
  let from = null;
  let swiped = false;
  viewer = h("div", { class: "viewer", role: "dialog", "aria-modal": "true", "aria-label": "Photo",
    onclick: () => (swiped ? (swiped = false) : closeViewer()),
    ontouchstart: (e) => {
      swiped = false;
      from = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
    },
    ontouchend: (e) => {
      if (!from) return;
      const dx = e.changedTouches[0].clientX - from.x;
      const dy = e.changedTouches[0].clientY - from.y;
      from = null;
      if (Math.abs(dx) < 45 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
      // The tap that some browsers send after a swipe mustn't close the photo.
      swiped = true;
      setTimeout(() => (swiped = false), 400);
      show(i + (dx < 0 ? 1 : -1));
    },
  },
    count, shut,
    pic,
    h("div", { class: "bar" }, photos.length > 1 && prev, source, photos.length > 1 && next),
  );
  document.body.append(viewer);
  document.body.style.overflow = "hidden";
  show(start);
  shut.focus({ preventScroll: true });
}

addEventListener("keydown", (e) => {
  if (!viewer) return;
  if (e.key === "Escape") closeViewer();
  if (e.key === "ArrowLeft") viewer.querySelector(".bar button:first-child")?.click();
  if (e.key === "ArrowRight") viewer.querySelector(".bar button:last-child")?.click();
});

if (["reload", "back_forward"].includes(performance.getEntriesByType?.("navigation")[0]?.type)) arrive(depths[step]);
route();
