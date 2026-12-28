// Shapes shared by the server and (as JSON) the page.

export type Place = {
  /** Short id used in URLs: the hex half of Google's data id. */
  cid: string;
  dataId: string;
  name: string;
  address: string | null;
  type: string | null;
  rating: number | null;
  reviews: number | null;
  price: string | null;
  thumbnail: string | null;
  lat: number | null;
  lng: number | null;
  /** "Open · Closes 10 PM", as Google words it at the time of the search. */
  open?: string | null;
  /** Opening hours by day name, as Google words them: { monday: "11 AM–10 PM", ... }. */
  hours?: Record<string, string>;
  /** Google's "About" labels by group, such as offerings: ["Vegan options"] or pets: ["Dogs allowed"]. */
  about?: Record<string, string[]>;
};

/** What Google's page for one place adds to a search result. Fetched once per read, one request. */
export type Details = {
  /** When it was fetched. */
  at: string;
  about: Record<string, string[]>;
  hours?: Record<string, string>;
  price: string | null;
  /** How busy it usually is: for each day name, [hour of the day, 0 to 100] pairs. */
  busy?: Record<string, [number, number][]>;
};

export type Review = {
  id: string;
  rating: number | null;
  text: string;
  /** ISO date, when the source gives one. */
  date: string | null;
  author: string;
  link: string | null;
  images: string[];
  likes: number;
  /** The reviewer's answers to Google's own questions: food, service and atmosphere scores and the like. */
  details?: Record<string, string | number>;
};

/** A keyword Google itself shows on the reviews tab, counted across every review. */
export type Topic = { keyword: string; mentions: number };

export type Feel = "love" | "like" | "mixed" | "bad";
export type Course = "starter" | "main" | "side" | "dessert" | "drink" | "other";

/** One reviewer talking about one menu item, as tagged by the model. */
export type Tagged = { review: number; name: string; feel: Feel; quote: string; course: Course };

/** Names that mean the same menu item. */
export type Group = { name: string; keys: string[]; course: Course | null };

export type Quote = {
  text: string;
  author: string;
  rating: number | null;
  date: string | null;
  link: string | null;
  feel: Feel;
};

export type Photo = { url: string; link: string | null };

export type Dish = {
  name: string;
  course: Course;
  /** Reviews that praise it. */
  fans: number;
  /** Of those, the ones that rave or tell you to get it. */
  raves: number;
  mixed: number;
  complaints: number;
  /** Reviews that talk about it at all. */
  mentions: number;
  /**
   * Praise for the family this dish leads, from reviews that don't say which kind:
   * "the shawarma is the best in town" beside the chicken shawarma plate.
   */
  general?: { name: string; fans: number } | null;
  google: Topic | null;
  score: number;
  /** One line written by the model from the quotes. */
  why: string | null;
  quotes: Quote[];
  photos: Photo[];
};

export type Verdict = "clear" | "close" | "thin";

export type ForTwo = { start: string | null; mains: string[]; finish: string | null };

export type Analysis = {
  /** Which way of counting produced this. See VERSION in analyze.ts. */
  version: number;
  place: Place;
  reviewsRead: number;
  newest: string | null;
  oldest: string | null;
  verdict: Verdict;
  dishes: Dish[];
  skip: Dish[];
  tips: { text: string; count: number }[];
  forTwo: ForTwo | null;
  /** Reviewer photos to fall back on when a dish has none of its own. */
  photos: Photo[];
  createdAt: string;
  model: string;
  /** True for the built-in example, which is not a real place. */
  sample?: boolean;
};
