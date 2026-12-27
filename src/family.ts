// Which of the names reviewers used are one dish, and which are a whole family of dishes.
// No model in here: it is all worked out from the words in the names and how often each is used.
//
// "shawarma plate" and "chicken plate" both sit inside "chicken shawarma plate" and nowhere else,
// so the three are one dish. Plain "shawarma" sits inside that and inside "beef shawarma" too, so
// it is a family: praise for it is real praise, but for no one dish in particular.

import { dishKey, sentenceCase } from "./text.ts";
import type { Group, Topic } from "./types.ts";

/** A name's key, the spelling reviewers used most, and how many reviews used it. */
export type Name = { key: string; shown: string; count: number };

/** A general name, and the key of the dish its praise is shown beside (the family's most talked-about one). */
export type Head = { name: string; keys: string[]; into: string };

export type Families = { groups: Group[]; heads: Head[] };

function distance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = row;
  }
  return prev[b.length];
}

/** "tabouleh" and "tabbouleh". Short words must match exactly: "tikka" is not "tikki". */
function closeWord(a: string, b: string): boolean {
  if (a === b) return true;
  const short = Math.min(a.length, b.length);
  return short >= 6 && distance(a, b) <= (short >= 9 ? 2 : 1);
}

/** Two spellings of one name: a letter or two apart, or the same words in another order. */
function sameSpelling(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  if (a.every((w, i) => closeWord(w, b[i]))) return true;
  const x = [...a].sort();
  const y = [...b].sort();
  return x.every((w, i) => w === y[i]);
}

type Node = { keys: string[]; words: Set<string>; list: string[]; shown: string; count: number };

export function families(names: Name[], topics: Topic[] = []): Families {
  // One node per name, spelling variants folded together. Most used first, so its spelling leads.
  const nodes: Node[] = [];
  for (const n of [...names].sort((a, b) => b.count - a.count || a.key.localeCompare(b.key))) {
    const list = n.key.split(" ").filter(Boolean);
    if (!list.length) continue;
    const twin = nodes.find((x) => sameSpelling(x.list, list));
    if (twin) {
      twin.keys.push(n.key);
      twin.count += n.count;
    } else nodes.push({ keys: [n.key], words: new Set(list), list, shown: n.shown, count: n.count });
  }

  /** Every word of `a` is in `b`, and `b` says more. */
  const inside = (a: Node, b: Node) => a.words.size < b.words.size && [...a.words].every((w) => b.words.has(w));

  const parent = nodes.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const members = (root: number) => nodes.filter((_, i) => find(i) === root);
  const total = (root: number) => members(root).reduce((sum, m) => sum + m.count, 0);
  /** The other dishes whose names say everything this one says, and more. */
  const above = (i: number) => [...new Set(nodes.flatMap((b, j) => (inside(nodes[i], b) && find(j) !== find(i) ? [find(j)] : [])))];

  // A name with exactly one longer form is a short way of saying it: "karaage" for "karaage chicken".
  // The longer form has to be in real use, or one reviewer's long description would rename a favourite.
  for (let round = 0, changed = true; changed && round < 8; round++) {
    changed = false;
    for (let i = 0; i < nodes.length; i++) {
      const up = above(i);
      if (up.length !== 1) continue;
      const longer = Math.max(...members(up[0]).filter((m) => inside(nodes[i], m)).map((m) => m.count));
      if (longer < nodes[i].count * 0.5) continue;
      parent[find(i)] = up[0];
      changed = true;
    }
  }

  // A name with several longer forms is a family. Shortest names first: "shawarma" before "chicken shawarma".
  const heads: { node: number; into: number }[] = [];
  const order = nodes.map((_, i) => i).sort((a, b) => nodes[a].words.size - nodes[b].words.size || nodes[b].count - nodes[a].count);
  for (const i of order) {
    const up = above(i).filter((root) => !heads.some((h) => find(h.node) === root));
    if (up.length < 2) continue;
    const sizes = up.map(total);
    // When nearly everyone just says "the pizza", the pizza is the dish and the few named kinds are part of it.
    if (Math.max(...sizes) < 2 || total(find(i)) > 2 * sizes.reduce((a, b) => a + b, 0)) {
      const mine = find(i);
      for (const root of up) parent[find(root)] = mine;
      continue;
    }
    heads.push({ node: i, into: up[sizes.indexOf(Math.max(...sizes))] });
  }

  const headRoots = new Set(heads.map((h) => find(h.node)));
  // "shawarma" may point at "chicken shawarma", itself a family: follow it down to a dish.
  for (const h of heads) {
    for (let hops = 0; hops < 5 && headRoots.has(find(h.into)); hops++) {
      const next = heads.find((x) => find(x.node) === find(h.into));
      if (!next || next === h) break;
      h.into = next.into;
    }
  }
  const topicFor = (keys: string[]) =>
    topics.filter((t) => keys.includes(dishKey(t.keyword))).sort((a, b) => b.mentions - a.mentions)[0]?.keyword ?? null;

  const groups: Group[] = [];
  for (const root of new Set(nodes.map((_, i) => find(i)))) {
    if (headRoots.has(root)) continue;
    const mine = members(root).sort((a, b) => b.count - a.count || a.list.length - b.list.length);
    const keys = mine.flatMap((m) => m.keys);
    // Google's own wording when it has one for this dish, otherwise what most reviewers called it.
    groups.push({ name: sentenceCase(topicFor(keys) ?? mine[0].shown), keys, course: null });
  }
  return {
    groups,
    heads: heads.map((h) => ({
      name: nodes[h.node].shown,
      keys: members(find(h.node)).flatMap((m) => m.keys),
      into: members(find(h.into)).sort((a, b) => b.count - a.count)[0].keys[0],
    })),
  };
}
