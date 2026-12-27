import { rankReviews, type Tags } from "../../src/analyze.ts";
import type { Ask } from "../../src/tag.ts";
import type { Place, Review, Topic } from "../../src/types.ts";

// `tags` from an earlier run can be sent back in, to count again without using the model.
type Body = { place: Place; reviews: Review[]; topics?: Topic[]; model?: string; tags?: Tags };

export default {
  async fetch(req: Request, env: { AI: Ai }): Promise<Response> {
    if (req.method !== "POST") return new Response("POST { place, reviews, topics?, model? }", { status: 405 });
    // POST /raw { model, messages, ...options }: one model call, returned untouched.
    if (new URL(req.url).pathname === "/raw") {
      const { model, ...options } = (await req.json()) as { model: string };
      const t = Date.now();
      try {
        return Response.json({ ms: Date.now() - t, out: await env.AI.run(model as Parameters<Ai["run"]>[0], options as never) });
      } catch (e) {
        return Response.json({ ms: Date.now() - t, error: String(e) });
      }
    }
    const { place, reviews, topics = [], model = "@cf/mistralai/mistral-small-3.1-24b-instruct", tags = null } = (await req.json()) as Body;
    const calls: { ms: number; chars: number; out: number; ok: boolean; raw?: string; usage?: unknown }[] = [];
    const ask: Ask = async (system, user, schema, maxTokens, attempt = 0) => {
      const t = Date.now();
      try {
        const out = (await env.AI.run(model as Parameters<Ai["run"]>[0], {
          messages: [{ role: "system", content: system }, { role: "user", content: user }],
          response_format: { type: "json_schema", json_schema: schema },
          max_tokens: maxTokens,
          temperature: attempt ? 0.5 : 0.1,
          repetition_penalty: 1.1,
        } as never)) as { response?: unknown; usage?: unknown };
        const r = out?.response ?? out;
        calls.push({ ms: Date.now() - t, chars: system.length + user.length, out: JSON.stringify(r).length, ok: true, raw: (typeof r === "string" ? r : JSON.stringify(r)).slice(0, 6000), usage: out?.usage });
        return r;
      } catch (e) {
        calls.push({ ms: Date.now() - t, chars: system.length + user.length, out: 0, ok: false });
        console.log("model error:", String(e));
        throw e;
      }
    };
    const started = Date.now();
    let learned: Tags | null = null;
    const analysis = await rankReviews(place, reviews, topics, { ask, model, tags, onTags: (t) => void (learned = t) });
    return Response.json({ ms: Date.now() - started, calls, analysis, tags: learned ?? tags });
  },
};
