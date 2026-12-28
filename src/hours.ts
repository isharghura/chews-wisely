// Opening hours as Google words them ("11 AM–10 PM", "5–10 PM", "Open 24 hours", "Closed"),
// and whether a place is open at a given moment.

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
  const s = text.replace(/\u202f|\u00a0/g, " ").toLowerCase().trim();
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

/** How busy it usually is at that hour, 0 to 100, or null if we don't know. */
export function busyAt(busy: Record<string, [number, number][]> | null | undefined, day: number, minute: number): number | null {
  const row = busy?.[DAYS[(day + 7) % 7]];
  const hit = row?.find(([hour]) => hour === Math.floor(minute / 60));
  return hit ? hit[1] : null;
}

/** The busiest hour of the week: which day, what hour. */
export function peak(busy: Record<string, [number, number][]> | null | undefined): { day: string; hour: number } | null {
  let best: { day: string; hour: number; score: number } | null = null;
  for (const [day, row] of Object.entries(busy ?? {})) {
    for (const [hour, score] of row) if (!best || score > best.score) best = { day, hour, score };
  }
  return best && best.score > 0 ? { day: best.day, hour: best.hour } : null;
}

export const dayName = (day: number) => DAYS[(day + 7) % 7];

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
