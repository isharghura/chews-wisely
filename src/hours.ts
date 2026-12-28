// Opening hours as Google words them ("11 AM–10 PM", "5–10 PM", "Open 24 hours", "Closed"),
// and whether a place is open at a given moment.

import tzlookup from "@photostructure/tz-lookup";

const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const DAY = 1440; // minutes

/** Minutes after midnight. "5" with no AM or PM borrows it from the other end of the range. */
function clock(text: string, borrowed: string | null): number | null {
  const m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/.exec(text.trim());
  if (!m) return null;
  const half = m[3] ?? borrowed;
  if (!half) return null;
  const hour = (Number(m[1]) % 12) + (half === "pm" ? 12 : 0);
  return hour * 60 + Number(m[2] ?? 0);
}

/** The stretches a place is open on one day, in minutes. A stretch past 1440 runs into the next morning. */
export function stretches(text: string): [number, number][] | null {
  // Around holidays Google adds a note: "5 PM–1 AM (New Year's Eve hours)".
  const s = text.replace(/\u202f|\u00a0/g, " ").replace(/\([^)]*\)/g, "").toLowerCase().trim();
  if (!s) return null;
  if (s.includes("closed")) return [];
  if (s.includes("24 hours")) return [[0, DAY]];
  const out: [number, number][] = [];
  for (const part of s.split(",")) {
    const ends = part.split(/[–—-]/);
    if (ends.length !== 2) return null;
    const half = /(am|pm)/.exec(ends[1])?.[1] ?? null;
    const from = clock(ends[0], half);
    let to = clock(ends[1], null);
    if (from === null || to === null) return null;
    if (to <= from) to += DAY;
    out.push([from, to]);
  }
  return out;
}

/**
 * Is it open on `day` (0 is Sunday) at `minute` of that day? `hours` maps day names to Google's wording.
 * Null when we don't have that day or can't read it: better to say nothing than to guess.
 */
export function openAt(hours: Record<string, string> | null | undefined, day: number, minute: number): boolean | null {
  if (!hours) return null;
  const on = (d: number) => {
    const key = Object.keys(hours).find((k) => k.toLowerCase() === DAYS[(d + 7) % 7]);
    return key ? stretches(hours[key]) : null;
  };
  const today = on(day);
  if (!today) return null;
  if (today.some(([a, b]) => minute >= a && minute < b)) return true;
  // Still open from last night?
  return (on(day - 1) ?? []).some(([a, b]) => minute + DAY >= a && minute + DAY < b);
}

export const dayName = (day: number) => DAYS[(day + 7) % 7];

/**
 * The time zone a spot on the map keeps, such as "America/Toronto". Hours are the restaurant's, so
 * the clock has to be too: looking up tomorrow's dinner in Miami from Vancouver, your own clock
 * is three hours out. Worked out from a small table that ships with the code. Nothing is asked.
 */
export function zoneAt(lat: number | null | undefined, lng: number | null | undefined): string | null {
  if (typeof lat !== "number" || typeof lng !== "number") return null;
  try {
    return tzlookup(lat, lng) || null;
  } catch {
    return null; // not a real spot on the map
  }
}

/** The day of the week and minute of the day right now in a time zone such as "America/Toronto". */
export function localNow(zone: string | undefined, at = new Date()): { day: number; minute: number } | null {
  if (!zone) return null;
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: zone, weekday: "long", hour: "numeric", minute: "numeric", hourCycle: "h23" }).formatToParts(at);
    const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
    const day = DAYS.indexOf(get("weekday").toLowerCase());
    return day < 0 ? null : { day, minute: (Number(get("hour")) % 24) * 60 + Number(get("minute")) };
  } catch {
    return null;
  }
}
