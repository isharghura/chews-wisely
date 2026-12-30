# Chews Wisely

<img src="public/static/logo.svg" width="72" alt="" align="right">

A free, open-source site that tells you what to order at a restaurant, from its Google reviews.

**Use it:** https://chewswisely.pages.dev

## Why

Working out what's good at a restaurant means scrolling through reviews and photos until a dish keeps coming up. Chews Wisely reads about 100 of the reviews and counts the dishes for you. No account, no ads.

## What you get

- **One pick**: the most praised dish, how many reviewers back it, and what they said about it.
- **Everything else, ranked**: the other dishes in order, the ones people complain about, and practical notes like "cash only".
- **A map** of restaurants within a 5, 10, 20 or 40 minute radius. Sort by closest, best overall, best value or best dishes, and hide the ones that are closed.
- **Diets**: vegetarian, vegan, pescatarian, halal, gluten-free, dairy-free, no nuts, no pork. The pick becomes the most praised dish that fits.
- **The place itself**: food, service and atmosphere scores, noise, waits, today's hours, whether to book, and how the price compares with places nearby.
- **Google Maps links**: paste one in place of a name. On Android, add the site to your home screen and it shows up in the Maps app's Share list.
- **Saved places**, kept on your device.

## How it works

- Reviews come from Google Maps through [SerpApi](https://serpapi.com), a mix of the most relevant and the newest. Google's own API only returns 5 per place.
- A small AI model on Cloudflare notes which dishes each review mentions and whether the reviewer liked them. The counting and ranking is plain code (`src/rank.ts`, `src/family.ts`), and every quote is checked against its review before it's shown.
- The pick has to be a dish you can order. Praise for "the sushi" in general, and for sides, sauces and drinks, goes under "Also praised". If hardly anyone names a dish, the page says the pick is a soft one.
- A place is saved for 30 days after it's read, so the next person gets it instantly.
- For diets, the model says what's normally in a dish (meat, fish, dairy, nuts and so on), and `src/diet.ts` works out which diets fit.
- Read places are plain HTML and listed in `/sitemap.xml`, so search engines can index them. Crawlers can't trigger a new read.
- The map is [MapLibre](https://maplibre.org) with [OpenFreeMap](https://openfreemap.org) tiles. Time zones come from [tz-lookup](https://github.com/photostructure/tz-lookup).

## Limits

- Counts are from about 100 reviews, not every review a place has.
- The AI sometimes misreads a review or splits one dish into two. The quotes are there so you can check.
- **Diet notes are a guess. If you have an allergy, ask the staff.** A dish can be marked as having nuts, but never as free of them.
- The map only lists the 20 or so restaurants Google shows first for a spot. If one is missing, search its name.
- Walking and driving times are estimated from straight-line distance.
- Dogs and outdoor seating only show up when reviewers mention them.
- The public site can read about 80 new restaurants a month (SerpApi's free plan) and roughly a dozen a day (Cloudflare's free AI allowance). Places already read always open.
- SerpApi scrapes Google Maps, which Google's terms don't really allow.

## Privacy

Your diet and saved places stay on your device, and your location isn't stored. Map searches send Google a grid point near the pin, not the pin itself. Searches are cached to save lookups, with nothing tying them to a visitor. Daily limits are counted against a hash of the IP address that changes every day.

## Stack

- Cloudflare Pages, with [Hono](https://hono.dev) on Pages Functions
- Cloudflare D1 (SQLite) for saved places and reviews
- Cloudflare Workers AI for reading reviews
- Plain HTML, CSS and JS in `public/`

## Run it locally

You need Node 24 and a free Cloudflare account. The AI runs on Cloudflare even in local development, so local reads use your account's daily allowance.

```sh
git clone https://github.com/isharghura/chews-wisely
cd chews-wisely
npm install
npx wrangler login
npm run db:migrate:local
npm run dev
```

This starts the site with a made-up example restaurant. To search real places, get a free SerpApi key and put it in `.dev.vars`:

```sh
SERPAPI_KEY=your-key
```

To work on the reading or ranking without spending lookups, run `node scripts/try/fake-source.mjs` and add `SOURCE_URL=http://127.0.0.1:8793/search.json` to `.dev.vars`. It serves the made-up reviews in `fixtures/`. `SERPAPI_KEY` still has to be set, but any value works.

```sh
npm test             # ranking, diet and parsing tests
npm run typecheck
npm run tally:local  # daily totals (npm run tally for the live site)
```

## Deploy your own

```sh
npx wrangler d1 create chewswisely
```

Copy the id it prints into `wrangler.jsonc`, then:

```sh
npm run db:migrate:remote
npx wrangler pages project create my-chews --production-branch main
npx wrangler pages deploy --project-name my-chews
npx wrangler pages secret put SERPAPI_KEY --project-name my-chews
npx wrangler pages deploy --project-name my-chews   # again, so it picks up the secret
```

## License

MIT
