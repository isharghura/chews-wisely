// Chews Wisely: the whole page. Two views (search, and one restaurant), no framework.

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

const slugOf = (place) =>
  `${place.name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "place"}-${place.cid}`;

/** Replaces the page. Skips the nothings that "cond && element" leaves behind. */
function paint(...kids) {
  app.replaceChildren(...kids.flat().filter((k) => k != null && k !== false));
}

// ---------- Getting around

let view = 0; // bumps on every navigation, so a slow answer never paints over a newer page

function go(url, replace = false) {
  history[replace ? "replaceState" : "pushState"]({}, "", url);
  route();
  scrollTo(0, 0);
}

function route() {
  view++;
  closeViewer();
  const m = location.pathname.match(/^\/r\/([^/]+)\/?$/);
  if (m) showPlace(decodeURIComponent(m[1]));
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

const placeRow = (p) =>
  h("li", null,
    h("a", { href: `/r/${p.slug}`, "data-link": true, onclick: () => sessionStorage.setItem(`cw:place:${p.cid}`, JSON.stringify(p)) },
      p.thumbnail ? img(p.thumbnail, 160) : h("div", { class: "thumb" }),
      h("div", { class: "txt" },
        h("div", { class: "name" }, p.name),
        h("div", { class: "where" }, [p.address, p.rating ? `${p.rating} on Google` : null].filter(Boolean).join(" · ")),
        p.topDish && h("div", { class: "get" }, `Get the ${lowerFirst(p.topDish)}`),
      ),
      h("span", { class: "chev", "aria-hidden": "true" }, "›"),
    ),
  );

function placeList(places) {
  const list = h("ul", { class: "places" }, places.map(placeRow));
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
      h("p", null, "Type a restaurant. Chews Wisely reads its Google reviews and tells you the dish people rave about, why, and how many of them say so."),
    ),
    form, under, results,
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

// ---------- One restaurant

function placeHead(place, extra) {
  const maps = place.cid && /^[0-9a-f]+$/.test(place.cid) ? `https://maps.google.com/?cid=${BigInt("0x" + place.cid)}` : null;
  return h("div", { class: "place" },
    h("h1", null, place.name),
    h("p", { class: "meta" },
      [place.type, place.address].filter(Boolean).join(" · "),
      place.rating ? h("span", null, (place.type || place.address ? " · " : "") + `${place.rating} on Google` + (place.reviews ? ` (${plural(place.reviews, "review")})` : "")) : null,
      maps && h("span", null, " · ", h("a", { href: maps, target: "_blank", rel: "noopener" }, "Map")),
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
  if (data.analysis) return showAnalysis(data.analysis, data.stale && data.canRead);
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
      if (ok && data.analysis) return showAnalysis(data.analysis);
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
    if (data.done && data.analysis) return showAnalysis(data.analysis);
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
        if (msg.done) return showAnalysis(msg.analysis);
        if (msg.error) return failed(msg.message);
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

function pick(a) {
  const [top, second] = a.dishes;
  const verdict =
    a.verdict === "clear" ? [h("b", null, "Clear winner."), second ? " Nothing else comes close." : ""]
    : a.verdict === "close" ? [h("b", null, "Close call"), ` with the ${lowerFirst(second.name)}.`]
    : [h("b", null, "A soft pick."), " Few reviews here name dishes, so take it lightly."];
  const [hero, ...rest] = top.photos;
  return h("section", { class: "pick" },
    h("p", { class: "label" }, "Get the"),
    h("h2", null, top.name),
    h("p", { class: "verdict" }, verdict),
    hero && h("button", { class: "shot", type: "button", "aria-label": `Photo from a review that mentions ${top.name}`, onclick: () => openViewer(top.photos, 0) }, img(hero.url, 1000, ".shot")),
    h("div", { class: "count" }, h("div", { class: "n" }, n(backers(top))), praise(top, a.reviewsRead)),
    googleLine(top),
    top.why && h("p", { class: "why" }, top.why),
    quoteList(top.quotes, 3),
    photoStrip(rest, top.name),
    top.photos.length ? h("p", { class: "caption" }, "Photos are from reviews that mention it.") : null,
  );
}

function rankRow(d, i, a) {
  const most = a.dishes[0].fans || 1;
  const li = h("li");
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
    h("span", { class: "pos" }, i + 2),
    h("span", { class: "txt" },
      h("span", { class: "name" }, d.name),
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

function showAnalysis(a, canRefresh = false) {
  const place = a.place;
  const top = a.dishes[0];
  document.title = top ? `At ${place.name}, get the ${lowerFirst(top.name)} · Chews Wisely` : `${place.name} · Chews Wisely`;
  if (!a.sample) remember(place, top?.name);

  const refresh = canRefresh
    ? h("span", null, " These reviews were read a while ago. ", h("button", { type: "button", onclick: () => read(place, false, view) }, "Read them again"), ".")
    : null;

  paint(
    topBar(place, a),
    placeHead(place, a.sample ? h("p", { class: "flag" }, "This is a made-up restaurant, here to show what a real answer looks like. Real ones come with reviewers' photos.") : null),
    top
      ? pick(a)
      : h("p", { class: "note" }, h("strong", null, "No clear dish here. "), `We read ${plural(a.reviewsRead, "review")} and people mostly talk about the place, not what they ate.`),
    a.dishes.length > 1 && h("section", null, h("h2", { class: "label" }, "Then, in order"), h("ol", { class: "rank" }, a.dishes.slice(1).map((d, i) => rankRow(d, i, a)))),
    a.forTwo && h("section", null, h("h2", { class: "label" }, "Order for two"), h("p", { class: "two" }, forTwo(a.forTwo))),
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
