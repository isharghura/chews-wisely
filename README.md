# Chews Wisely

<img src="public/static/logo.svg" width="72" alt="" align="right">

I can never decide what to order. Every time I sit down at a restaurant I end up scrolling through Google reviews and photos trying to work out what's actually good there, and it takes forever. So I made this to do the scrolling for me.

You type in a restaurant, or open the map and pick one near you. It reads about 100 of the place's Google reviews and tells you which dish people keep bringing up, how many of them, and what they said about it. Under that you get the other dishes in order, the ones people complain about, and any practical stuff reviewers mention, like "cash only" or "there's always a line on weekends".

Try it here: https://chewswisely.pages.dev

It's free and there's no sign-up. I'm not selling anything, I just wanted it to exist.

## How it works

It finds the restaurant on Google Maps and pulls about 100 reviews, a mix of the ones Google ranks as most relevant and the newest ones. Both come through [SerpApi](https://serpapi.com), because Google's own API only hands out 5 reviews per place.

You can also paste a link from Google Maps in place of a name: the one in the address bar, or the short one its Share button gives. The link says exactly which place you mean, so there's no "Which one?" to answer, and a place the site has seen before opens without asking Google anything. A short link has to be followed to see where it goes. Only Google's own two short-link hosts are ever asked, and the page it points to is never loaded. On Android, once the site is on your home screen, it shows up in the Maps app's Share list too.

A small AI model on Cloudflare then goes through each review and writes down which dishes it mentions and whether the person liked them. That's the only thing the model does. The counting and ranking is ordinary code in `src/rank.ts` and `src/family.ts`, so the numbers are real counts, and every quote on the page is checked against the review it came from before it's shown. The photos are the ones reviewers posted.

The pick has to be something you can actually order. "Get the sushi" at a sushi bar is no help, and garlic sauce isn't dinner. So praise for the whole kitchen, and for sides, sauces and drinks, is still counted and shown, but under "Also praised", and the pick is the most praised dish with a name. If hardly anyone names one, it leaves the order alone and says the pick is a soft one.

Once a place has been read it's saved for 30 days, so the next person gets it instantly. Start typing a name and the places already read show up under the box before you've searched, and those open straight away. A link to a read place carries the answer inside the page, so whoever you send it to doesn't wait either.

That answer is in the page as plain HTML too, so a search engine can read it. Each read place has a title and a first line that say what to order, and `/sitemap.xml` lists them all. Places nobody has read are marked as not worth listing, and a crawler can't set off a read: `robots.txt` keeps it out of search and the API, and the read itself turns away anything that says it's a bot. Otherwise one curious crawler could use up the month.

The map is [MapLibre](https://maplibre.org) with [OpenFreeMap](https://openfreemap.org) tiles, so there's no map key to set up. You move the map under a pin, pick how far you'd walk (5, 10, 20 or 40 minutes, and the last one is really a short drive), and it lists the restaurants inside the ring. You can sort them: closest, best overall (stars, but a 4.9 from a dozen people doesn't beat a 4.7 from thousands), best value, or just the best dishes around, and hide the ones that are shut. Green dots are places that have been read. Tap any dot and the place comes up as a card on the map: what it is, how far, and what to get. Where you are isn't stored. When it asks Google what's around, it sends a grid point near the pin, not the pin itself.

Google asks reviewers a few questions about their visit: scores for food, service and atmosphere, what they spent, how loud it was, how long they waited. Each restaurant's page adds those up under "The place", along with today's hours and whether you need to book. Open or closed goes by the time at the restaurant, not on your phone, so it's right when you're planning a trip from another time zone. The time zone comes from the restaurant's spot on the map with [tz-lookup](https://github.com/photostructure/tz-lookup), a small table that ships with the code, so nothing is asked of anyone. Price is also compared with the places read nearby: cheaper than most, about average, or pricier. It's measured against what a meal for one typically costs right there, so it means the same thing in any city or currency.

There's a Save button on every restaurant, for places you want to try. The list is kept on your phone, like the diet. The home page also shows what's been read near you, and that's the only thing other people's lookups are used for.

You can also set a diet (vegetarian, vegan, pescatarian, halal, gluten-free, dairy-free, no nuts, no pork). It's kept on your phone, there's no account. With one on, the pick becomes the most praised dish that fits, every other dish gets a mark saying whether it fits, doesn't, or can't be told from the name, and the map can rank places by what they've got for you. The notes come from two places: the dish's name (code in `src/diet.ts`, which only ever rules a dish out) and one question to the AI about what's normally in each dish: meat, fish, pork, alcohol, dairy, egg, gluten, nuts. The diets are worked out from those answers in code. I ask about ingredients because asking "is it vegetarian?" got a chocolate milkshake marked as a no.

## Running your own

The public site runs entirely on free tiers, which means it can only read so many new restaurants: about 80 a month (SerpApi's free plan) and roughly a dozen a day (Cloudflare's free AI allowance, which resets at midnight UTC, sometimes a few hours late). If it's run out, or you'd just like your own, it takes about ten minutes. You need Node 24, a free Cloudflare account and a free SerpApi key.

```
git clone https://github.com/isharghura/chews-wisely
cd chews-wisely
npm install
npx wrangler login
npm run db:migrate:local
npm run dev
```

That gets you the site locally with a made-up example restaurant. The login is there because the AI runs on Cloudflare even when everything else is on your machine, so local reads come out of your account's daily allowance too. To search real places, make a file called `.dev.vars` with your key in it:

```
SERPAPI_KEY=your-key
```

And to put it online:

```
npx wrangler d1 create chewswisely
```

Copy the id that prints into `wrangler.jsonc`, then:

```
npm run db:migrate:remote
npx wrangler pages project create my-chews --production-branch main
npx wrangler pages deploy --project-name my-chews
npx wrangler pages secret put SERPAPI_KEY --project-name my-chews
npx wrangler pages deploy --project-name my-chews
```

The second deploy isn't a typo. Pages only picks up a new secret on the next deploy, and until then the site says search isn't switched on. I found that out the slow way.

If you're changing how the reading or ranking works, you don't have to burn real requests. Run `node scripts/try/fake-source.mjs` and add `SOURCE_URL=http://127.0.0.1:8793/search.json` to `.dev.vars`, and it'll use the practice reviews in `fixtures/` (I wrote those, they're not real reviews). `SERPAPI_KEY` still has to be set to something for search to switch on, but any value will do.

`npm test` runs the tests.

`npm run tally` shows how the limits are holding up on the live site: for each day, how many answers were shown, how many new places were read, and how many times someone was turned away and why (`read:out` is the AI's daily allowance, `read:budget` the month's lookups, `read:slow_down` one visitor's six a day). They're counts and nothing else. Nothing in them says who was there or what they looked for. `npm run tally:local` does the same for your machine.

## Things to know

The counts are from a sample of about 100 reviews, not every review a place has. The page says so.

The AI sometimes misreads a review or calls the same dish two different things. That's why the quotes are always shown next to the numbers, so you can judge for yourself.

The diet notes are a guess. Nobody here has seen the kitchen, a "usually vegetarian" dish can still be fried in the same oil as the chicken, and "halal" for meat only shows up when reviewers say the place is. Nuts are stricter: a dish can be marked as having nuts, but never as free of them, because the first AI I tried called every dish nut-free, cashew pudding included. Set meals and platters never read as gluten-free or dairy-free either, since the name doesn't say what bread comes with them. If you have an allergy, ask the staff. Every page with a diet on says the same thing.

The map only lists the 20 or so restaurants Google shows first for a spot. If yours is missing, type its name.

Walking and driving times are a guess from straight-line distance. The Directions link on a restaurant's page opens the real route in Google Maps.

I wanted to show whether a place allows dogs, has a patio, and how busy it gets by the hour. Google doesn't hand any of that out through SerpApi (I checked), so dogs and outdoor seating only show up when reviewers mention them. No row doesn't mean no.

SerpApi works by reading Google Maps the way a browser would, which Google's terms don't really allow. That's a big part of why this is a free side project and not a business.

## License

MIT. Do what you like with it.
