// A Google Maps link, taken apart.
// Someone choosing where to eat often has the place open in Maps already. Its link says exactly
// which place they mean, which a typed name can't always do: no "Which one?" to answer.

import { cidOf } from "./serp.ts";

export type Linked = {
  /** The place's id, the same one a search gives it. Null when the link doesn't carry one. */
  cid: string | null;
  /** What the link calls the place. Good enough to search by, not to show. */
  name: string | null;
  at: { lat: number; lng: number } | null;
};

/** The first web address in some text. Maps shares a place as its name, a line break, then the link. */
export function linkIn(text: string): URL | null {
  const m = /(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}\/[^\s<>"']*/i.exec(text);
  if (!m) return null;
  try {
    return new URL((/^https?:/i.test(m[0]) ? m[0] : `https://${m[0]}`).replace(/[),.;!?]+$/, ""));
  } catch {
    return null;
  }
}

/**
 * Is this a Google Maps address? "short" is a share link, which has to be followed to find out
 * where it goes. "long" says so itself.
 */
export function mapsLink(url: URL): "short" | "long" | null {
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const host = url.hostname.toLowerCase();
  if (host === "maps.app.goo.gl") return url.pathname.length > 1 ? "short" : null;
  if (host === "goo.gl") return url.pathname.startsWith("/maps/") ? "short" : null;
  // google.com, google.ca, google.co.uk, google.com.au, with www. or maps. in front.
  const m = /^(www\.|maps\.)?google\.(?:com|[a-z]{2}|com?\.[a-z]{2})$/.exec(host);
  if (!m) return null;
  return m[1] === "maps." || url.pathname.startsWith("/maps") ? "long" : null;
}

const decode = (s: string) => {
  try {
    return decodeURIComponent(s.replace(/\+/g, " "));
  } catch {
    return s.replace(/\+/g, " ");
  }
};

const spotOf = (lat: string, lng: string) => {
  const at = { lat: Number(lat), lng: Number(lng) };
  return Math.abs(at.lat) <= 90 && Math.abs(at.lng) <= 180 ? at : null;
};

/**
 * Reads a long Maps address: which place, what it's called, and where it is.
 * A place's page looks like "/maps/place/Elgin+Street+Diner/@45.41,-75.68,17z/data=...!1s0x4cce05af6e9261e9:0x411076ce3fe338c3!8m2!3d45.41!4d-75.68..."
 */
export function readLink(url: URL): Linked {
  const path = url.pathname;
  const place = /^\/maps\/place\/([^/]+)/.exec(path);
  const search = /^\/maps\/search\/([^/@]+)/.exec(path);

  // The id is the two hex numbers after "!1s". Directions carry one for each end, so only a place's own page is trusted.
  let id = place ? (/!1s(0x[0-9a-f]+:0x[0-9a-f]+)/i.exec(decode(path))?.[1] ?? null) : null;
  // Links shared from the phone app sometimes put it in "ftid" instead.
  const ftid = url.searchParams.get("ftid");
  if (!id && ftid && /^0x[0-9a-f]+:0x[0-9a-f]+$/i.test(ftid)) id = ftid;
  let cid = id ? cidOf(id) : null;
  // "?cid=" is the same number written in decimal.
  const decimal = url.searchParams.get("cid");
  if (!cid && decimal && /^\d{1,20}$/.test(decimal)) cid = BigInt(decimal).toString(16);
  // Leading zeros are the same place, written differently.
  cid = cid ? cid.replace(/^0+(?=.)/, "") : null;

  const called = place ? decode(place[1]) : search ? decode(search[1]) : (url.searchParams.get("q") ?? url.searchParams.get("query"));
  // A pin dropped on the map is "called" its coordinates. That isn't a name to search by.
  const name = called && /\p{L}/u.test(called) ? called.replace(/\s+/g, " ").trim().slice(0, 120) : null;

  // The place's own spot ("!3d...!4d...") beats the middle of the map as it was being looked at ("@...").
  const own = /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/.exec(path);
  const view = /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/.exec(path);
  const at = own ? spotOf(own[1], own[2]) : view ? spotOf(view[1], view[2]) : null;

  return { cid, name, at };
}

/**
 * Follows a share link to the long address it stands for. It reads where each answer points and
 * never loads the page there, and it only ever asks Google's two short-link hosts.
 */
export async function follow(url: URL, get: (url: string, init: RequestInit) => Promise<Response> = fetch): Promise<URL | null> {
  let at = url;
  for (let hop = 0; hop < 3; hop++) {
    if (mapsLink(at) !== "short") return null;
    let res: Response;
    try {
      res = await get(at.href, { redirect: "manual", signal: AbortSignal.timeout(6000) });
    } catch {
      return null;
    }
    const to = res.headers.get("Location");
    await res.body?.cancel().catch(() => {});
    if (res.status < 300 || res.status >= 400 || !to) return null;
    let next: URL;
    try {
      next = new URL(to, at);
      // Some countries get a question about cookies first. Where it was headed is in "continue".
      if (next.hostname === "consent.google.com") next = new URL(next.searchParams.get("continue") ?? "");
    } catch {
      return null;
    }
    if (mapsLink(next) === "long") return next;
    at = next;
  }
  return null;
}
