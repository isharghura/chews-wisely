# Order Envy

Know what to get before you sit down. Type a restaurant and get the dish people rave about, why, how many reviewers back it, the rest of the menu ranked, what to skip, and tips for the visit.

Live at https://orderenvy.pages.dev

## How it works

1. **Search** finds the place on Google Maps (through SerpApi).
2. **Read** pulls about 100 of its reviews: Google's "most relevant" ones and the newest.
3. A model on Cloudflare Workers AI notes, for each review, which menu items it talks about and how the reviewer felt. It also groups names that mean the same dish and writes the one-line "why".
4. **Plain code does the counting and ranking** (`src/rank.ts`). Quotes are only shown if they really appear in the review, and photos are the ones reviewers attached.
5. The result is saved for 30 days, so a place is only read once and then opens instantly for everyone.

## Run it

```
npm install
npm run db:migrate:local
npm run dev
```

Without a key the site shows the built-in example and anything already read. To switch search on, put a SerpApi key in `.dev.vars`:

```
SERPAPI_KEY=your-key
```

To try the whole flow without spending real requests, run the stand-in source (`node scripts/try/fake-source.mjs`) and add `SOURCE_URL=http://127.0.0.1:8793/search.json` to `.dev.vars`. It serves the practice reviews in `fixtures/`, which are made up for testing.

`npm test` runs the tests, `npm run typecheck` checks types.

## Deploy

Cloudflare Pages project `orderenvy` with a D1 database `orderenvy` and a Workers AI binding (see `wrangler.jsonc`).

```
npm run db:migrate:remote
npx wrangler pages secret put SERPAPI_KEY --project-name orderenvy
```

## Limits

The free SerpApi plan allows 250 requests a month and one restaurant costs about 4, so the site stops reading new places at 240 requests a month (`SERP_MONTHLY_CAP`), and one visitor can have 6 new places read a day. Places already read always open.

## Layout

- `src/serp.ts` the review source, turned into our own shapes
- `src/tag.ts` the prompts, and checks on what the model returns
- `src/rank.ts` counting, ranking, verdict, order for two
- `src/analyze.ts` one restaurant start to finish
- `src/app.ts` the API and share previews
- `public/` the page (plain HTML, CSS and JS)
- `scripts/try/` local-only tools for trying prompts and models
