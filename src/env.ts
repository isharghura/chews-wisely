export type Bindings = {
  DB: D1Database;
  AI: Ai;
  ASSETS: Fetcher;
  /** SerpApi key. Without it the site still shows everything already read, plus the example. */
  SERPAPI_KEY?: string;
  /** Local testing only: a stand-in for SerpApi (see scripts/try/fake-source.mjs). */
  SOURCE_URL?: string;
  /** Optional: a different Workers AI model. */
  AI_MODEL?: string;
  DIET_MODEL?: string;
  /** Optional: how many SerpApi requests the site may make per month (default 240 of the free 250). */
  SERP_MONTHLY_CAP?: string;
};

export const now = () => new Date().toISOString();
