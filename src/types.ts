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

/**
 * Why a name can't be the answer to "what should I get": it's the whole kitchen ("the sushi" at a
 * sushi bar), or something that goes with a dish rather than being one.
 */
export type Extra = "general" | "side" | "sauce" | "drink";

export type Dish = {
  name: string;
  course: Course;
  /** Set when reviewers praise it but it shouldn't be the pick. See extraOf in rank.ts. */
  extra?: Extra;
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
  /** Which diets it fits: "y", "n", or missing when we can't tell. See diet.ts. */
  fits?: Partial<Record<string, "y" | "n">>;
  quotes: Quote[];
  photos: Photo[];
};

export type Verdict = "clear" | "close" | "thin";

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
  /** Reviewer photos to fall back on when a dish has none of its own. */
  photos: Photo[];
  createdAt: string;
  model: string;
  /** Where the diet notes on the dishes came from: the model and the names, or the names alone. */
  diets?: "model" | "names";
  /** What reviewers say about eating here on a diet: a count and a sentence or two for each. */
  dietTalk?: Partial<Record<string, { n: number; quotes: string[] }>>;
  /** True for the built-in example, which is not a real place. */
  sample?: boolean;
};
