import app from "../src/app.ts";
import type { Bindings } from "../src/env.ts";

// Every dynamic route (listed in public/_routes.json) goes through the Hono app.
export const onRequest: PagesFunction<Bindings> = (ctx) =>
  app.fetch(ctx.request, ctx.env, {
    waitUntil: ctx.waitUntil.bind(ctx),
    passThroughOnException: ctx.passThroughOnException.bind(ctx),
    props: {},
  });
