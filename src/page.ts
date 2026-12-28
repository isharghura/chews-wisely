// A read place's page, written out as HTML on the server.
// The page in the browser draws all of this again with more on it (photos, diets, the place's hours).
// This copy is for whoever reads the page without running it: a search engine working out what the
// page is about, and a person on a slow connection in the second before the script arrives.
// It uses the same class names as app.js, so it looks like the top of the real thing.

import { sized, slug, words } from "./text.ts";
import type { Analysis, Dish, Place } from "./types.ts";

/** Text from reviews and place names goes into HTML only through here. They are strangers' words. */
export const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);

const n = (x: number) => x.toLocaleString("en");
const plural = (count: number, one: string, many = one + "s") => `${n(count)} ${count === 1 ? one : many}`;
export const lowerFirst = (s: string) => (/^[A-Z][a-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s);
const monthYear = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en", { month: "short", year: "numeric", timeZone: "UTC" }) : "");

/** Everyone behind a dish: those who name it, and those who praise its whole family. */
const backers = (d: Dish) => d.fans + (d.general?.fans ?? 0);

/** The town out of a street address: "374 Elgin St, Ottawa, ON K2P 1N1, Canada" is Ottawa. The same as in app.js. */
export function cityOf(address: string | null | undefined): string | null {
  const parts = (address ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  if (parts.length < 2) return null;
  // Find the part with the postcode in it. The town is in there too ("Sydney NSW 2000"), or just before ("Ottawa, ON K2P 1N1").
  let i = parts.length - 1;
  while (i > 0 && !/\d/.test(parts[i])) i--;
  if (i === 0) i = -1;
  if (i < 0) return parts[1];
  const left = parts[i].split(/\s+/).filter((w) => !/\d/.test(w) && !/^[A-Z]{1,3}$/.test(w)).join(" ");
  return left || (i > 1 ? parts[i - 1] : null);
}

/** The one address a place's page goes by. Any "/r/anything-<id>" opens it, so search engines are told which is the real one. */
export const pathOf = (place: Pick<Place, "name" | "cid">) => `/r/${slug(place.name)}-${place.cid}`;

// Search engines, link previews and scripts. "Cubot" is a make of phone, not a robot.
const CRAWLER = /(?<!cu)bot\b|crawl|spider|slurp|headless|lighthouse|facebookexternalhit|whatsapp|preview|python-requests|curl\/|wget/i;
/** Is this a program reading the site, going by what it calls itself? No name at all counts as one. */
export const isCrawler = (agent: string | undefined | null) => !agent || CRAWLER.test(agent);

/** The dishes after the pick, as the page lists them: real dishes first, in order. */
function others(a: Analysis): Dish[] {
  const [top, ...rest] = a.dishes;
  return top?.extra ? rest : rest.filter((d) => !d.extra);
}

/**
 * What a search result says under the title. It answers the question someone typed ("what to
 * order at ...") in the first few words, then adds what fits in the space a result gets.
 */
export function describe(a: Analysis): string {
  const top = a.dishes[0];
  const town = cityOf(a.place.address);
  // Not twice: "Elgin Street Diner in Ottawa", but "Riviera Ottawa" as it is.
  const where = `${a.place.name}${town && !words(a.place.name).join(" ").includes(words(town).join(" ")) ? ` in ${town}` : ""}`;
  if (!top) return `What reviewers say about ${where}, from ${plural(a.reviewsRead, "Google review")}.`;
  let out = `What to order at ${where}: the ${lowerFirst(top.name)}, praised in ${n(backers(top))} of ${n(a.reviewsRead)} Google reviews read.`;
  const next = others(a).slice(0, 2).map((d) => `the ${lowerFirst(d.name)}`);
  const more = [next.length ? ` Then ${next.join(" and ")}.` : "", a.skip[0] ? ` Reviewers say to skip the ${lowerFirst(a.skip[0].name)}.` : ""];
  for (const part of more) if (out.length + part.length <= 200) out += part;
  return out;
}

function quotes(d: Dish, max: number): string {
  const list = d.quotes.slice(0, max);
  if (!list.length) return "";
  return `<div class="quotes">${list
    .map((q) => `<blockquote><p>\u201c${esc(q.text)}\u201d</p><footer>${esc([q.author, q.rating ? `${q.rating} of 5` : "", monthYear(q.date)].filter(Boolean).join(" · "))}</footer></blockquote>`)
    .join("")}</div>`;
}

/** What goes inside the page's <main> for a place that has been read. */
export function answerHtml(a: Analysis): string {
  const place = a.place;
  const top = a.dishes[0];
  const maps = /^[0-9a-f]+$/.test(place.cid) ? `https://maps.google.com/?cid=${BigInt("0x" + place.cid)}` : null;
  const out: string[] = [
    `<header class="top"><a class="brand" href="/" aria-label="Chews Wisely, home"><img src="/static/logo.svg" alt="" width="30" height="30"><span>Chews <em>Wisely</em></span></a></header>`,
    `<div class="place"><h1>${esc(place.name)}</h1>`,
    place.rating
      ? `<p class="quick"><span title="Rating on Google"><span class="stars" aria-hidden="true"><i style="width:${Math.max(0, Math.min(5, place.rating)) * 20}%"></i></span><b>${place.rating.toFixed(1)}</b>${place.reviews ? `<span class="n">(${n(place.reviews)})</span>` : ""}</span></p>`
      : "",
    place.type || place.address ? `<p class="meta">${esc([place.type, place.address].filter(Boolean).join(" · "))}</p>` : "",
    maps || place.address
      ? `<p class="go">${maps ? `<a href="${maps}" target="_blank" rel="noopener">Map</a>` : ""}${
          place.address ? `<a href="https://www.google.com/maps/dir/?api=1&amp;destination=${encodeURIComponent(`${place.name}, ${place.address}`)}" target="_blank" rel="noopener">Directions</a>` : ""
        }</p>`
      : "",
    `</div>`,
  ];

  if (!top) {
    out.push(`<p class="note"><strong>No clear dish here. </strong>We read ${plural(a.reviewsRead, "review")} and people mostly talk about the place, not what they ate.</p>`);
  } else {
    const praise = top.general ? `praise the ${esc(top.general.name)}` : "praise it";
    const photo = top.photos[0];
    out.push(
      `<section class="pick"><p class="label">Get the</p><h2>${esc(top.name)}</h2>`,
      photo ? `<div class="shot"><img src="${esc(sized(photo.url, 1000))}" alt="${esc(`${top.name} at ${place.name}, from a review`)}" referrerpolicy="no-referrer"></div>` : "",
      `<div class="count"><div class="n">${n(backers(top))}</div><div class="of">of ${n(a.reviewsRead)} reviews read ${praise}</div></div>`,
      top.why ? `<p class="why">${esc(top.why)}</p>` : "",
      quotes(top, 3),
      `</section>`,
    );
    const rest = others(a);
    if (rest.length) {
      out.push(
        `<section><h2 class="label">Then, in order</h2><ol class="rank">`,
        ...rest.slice(0, 8).map(
          (d, i) =>
            `<li><div class="row"><span class="pos">${i + 2}</span><span class="txt"><span class="name">${esc(d.name)}</span><span class="stat"><b>${n(d.fans)}</b> ${d.fans === 1 ? "praises it" : "praise it"}</span>${
              d.quotes[0] ? `<span class="peek">\u201c${esc(d.quotes[0].text)}\u201d</span>` : ""
            }</span></div></li>`,
        ),
        `</ol></section>`,
      );
    }
  }

  if (a.skip.length) {
    out.push(
      `<section class="bad"><h2 class="label">Skip</h2><ul class="skip">`,
      ...a.skip.map(
        (d) => `<li><span class="name">${esc(d.name)}</span><span class="stat">${plural(d.complaints, "complaint")}${d.fans ? `, ${plural(d.fans, "fan")}` : ""}</span>${d.quotes[0] ? `<p>\u201c${esc(d.quotes[0].text)}\u201d</p>` : ""}</li>`,
      ),
      `</ul></section>`,
    );
  }
  if (a.tips.length) {
    out.push(`<section><h2 class="label">Know before you go</h2><ul class="tips">`, ...a.tips.map((t) => `<li>${esc(t.text)}${t.count > 1 ? `<span>${plural(t.count, "review")}</span>` : ""}</li>`), `</ul></section>`);
  }
  out.push(
    `<div class="method"><p>${
      place.reviews && place.reviews > a.reviewsRead ? `${n(a.reviewsRead)} of ${n(place.reviews)} Google reviews read` : `${plural(a.reviewsRead, "Google review")} read`
    }${a.newest ? ` · newest from ${monthYear(a.newest)}` : ""}</p></div>`,
  );
  return out.join("");
}
