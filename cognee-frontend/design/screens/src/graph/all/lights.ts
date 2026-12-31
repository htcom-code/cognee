import type { Shine } from "../shine";
import type { Graph } from "./data";

/** A `Shine` with the places of the things in the lists of the graph. */
export interface Lights { open: number | null; things: number[]; links: ReadonlySet<number>; /** Where dots or arrows go, from and to. */ paths: [number, number][] }

/** Null when nothing of it is in this graph, or when it leaves all as they are. */
export function lightsOf(graph: Graph, shine: Shine): Lights | null {
  const { at, start, to, link, pairs, types, codes, type } = graph, open = shine.open === null ? null : at.get(shine.open) ?? null, { bright, lines } = shine;
  const near = open === null ? [] : [open, ...to.subarray(start[open], start[open + 1])], kind = bright && typeof bright === "object" && !Array.isArray(bright) ? types.findIndex((name, nth) => name === bright.type && !codes[nth]) : -1;
  const things = bright === null ? [] : bright === "near" ? near : Array.isArray(bright) ? bright.flatMap((id) => at.get(id) ?? []) : graph.ids.flatMap((_, one) => type[one] === kind ? [one] : []);
  if (!things.length) return null;
  const links = new Set<number>(), paths: [number, number][] = [], among = new Set(things);
  if (typeof lines === "object") {
    const a = at.get(lines.from), b = at.get(lines.to);
    if (a !== undefined && b !== undefined) { for (let one = start[a]; one < start[a + 1]; one++) if (to[one] === b) links.add(link[one]); paths.push([a, b]); }
  } else if (lines !== "none") {
    const wanted = lines === "open" ? (open === null ? [] : [open]) : things;
    for (const one of wanted) for (let next = start[one]; next < start[one + 1]; next++) if (among.has(to[next])) links.add(link[next]);
    for (const one of links) paths.push([pairs[one * 2], pairs[one * 2 + 1]]);
  }
  return { open, things, links, paths: shine.arrows || shine.passes !== undefined ? paths : [] };
}
