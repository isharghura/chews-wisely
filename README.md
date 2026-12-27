<p align="center">
  <img src="public/static/logo.svg" width="96" alt="">
</p>

<h1 align="center">Chews Wisely</h1>

<p align="center">
  Know what to get before you sit down.<br>
  <a href="https://chewswisely.pages.dev"><b>chewswisely.pages.dev</b></a>
</p>

Type a restaurant. Chews Wisely reads about a hundred of its Google reviews and tells you **the dish to get**, why, and how many reviewers back it. Then the rest of the menu in order, what to skip, tips for the visit and an order for two. The quotes and photos are the reviewers' own.

It exists because the first thing many of us do at a restaurant is scroll through reviews and photos trying to work out what's good. This does the scrolling.

Free, open source, no accounts, no ads.

## What you get

- **The dish**: its name, a photo, "34 of 108 reviews read praise it", a one-line why, and real quotes.
- **A verdict**: clear winner, close call, or a soft pick when few reviews name dishes.
- **The rest, ranked**, each with its count, a quote and photos.
- **Skip**: dishes people warn against, with the complaint.
- **Know before you go**: waits, cash only, what to ask for.
- **Order for two**: a short suggested order.
- **A share link** for each restaurant that names the dish in its preview.

## How it works

1. **Search** finds the place on Google Maps, through [SerpApi](https://serpapi.com).
2. **Read** pulls about 100 of its reviews: Google's "most relevant" ones and the newest.
3. A model on [Cloudflare Workers AI](https://developers.cloudflare.com/workers-ai/) notes which menu items each review talks about and how the reviewer felt. That is all it decides.
4. **Plain code does the counting and ranking** (`src/rank.ts`). A quote is only shown if it really appears in the review, and photos are the ones reviewers attached.
5. The answer is saved for 30 days, so a place is read once and then opens instantly for everyone.

The counts are a sample of a place's reviews, not all of them, and the page says so.

## Run your own

You need Node 24, a free [Cloudflare](https://dash.cloudflare.com/sign-up) account and a free [SerpApi](https://serpapi.com) key (250 requests a month).

```
git clone https://github.com/isharghura/chews-wisely
cd chews-wisely
npm install
npm run db:migrate:local
npm run dev
```

Without a key the site shows the built-in example. To switch search on locally, put your key in a file named `.dev.vars`:

```
SERPAPI_KEY=your-key
```

To put it online:

```
npx wrangler d1 create chewswisely          # then copy the id it prints into wrangler.jsonc
npm run db:migrate:remote
npx wrangler pages project create my-chews --production-branch main
npx wrangler pages deploy --project-name my-chews
npx wrangler pages secret put SERPAPI_KEY --project-name my-chews
```

`npm test` runs the tests and `npm run typecheck` checks types.

To work on the reading and ranking without spending real requests, run the stand-in source (`node scripts/try/fake-source.mjs`) and add `SOURCE_URL=http://127.0.0.1:8793/search.json` to `.dev.vars`. It serves the practice reviews in `fixtures/`, which are made up.

## Limits and cost

It costs nothing to run. The free SerpApi plan allows 250 requests a month and a restaurant takes 2 or 3, so by default the site stops reading new places at 240 requests a month (`SERP_MONTHLY_CAP`) and one visitor can have 6 new places read a day. Places already read always open. The public site shares one small allowance between everyone, which is the best reason to run your own.

## Good to know

- SerpApi reads Google Maps on your behalf. That is a gray area under Google's terms: fine for a personal tool, a risk for anything big.
- The dish names and counts come from a language model's reading of reviews. It is usually right and sometimes not, so the page always shows the quotes it counted.

## Layout

- `src/serp.ts` the review source, turned into our own shapes
- `src/tag.ts` the prompts, and checks on what the model returns
- `src/rank.ts` counting, ranking, verdict, order for two
- `src/analyze.ts` one restaurant start to finish
- `src/app.ts` the API and share previews
- `public/` the page (plain HTML, CSS and JS, no build step)
- `scripts/try/` local-only tools for trying prompts and models

## License

[MIT](LICENSE)
