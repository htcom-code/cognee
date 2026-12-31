import { looksOf, shortName, type TypeLook } from "../look";
import type { AllOfGraph, Thing } from "../types";

/** The same as the server gives, with what is needed to look things up fast. */
export interface Graph extends AllOfGraph { count: number; at: Map<string, number>; /** The neighbours of n are `to[start[n]]` up to `to[start[n + 1]]`, and `link` is the place of the connection. */ start: Uint32Array; to: Uint32Array; link: Uint32Array; /** Most connected first. */ order: Uint32Array; /** Of each type. */ looks: TypeLook[]; /** What is written in the picture. */ short: string[] }

export function indexed(all: AllOfGraph): Graph {
  const count = all.ids.length, start = new Uint32Array(count + 1), { pairs } = all;
  for (const one of pairs) start[one + 1]++;
  for (let one = 0; one < count; one++) start[one + 1] += start[one];
  const next = start.slice(), to = new Uint32Array(pairs.length), link = new Uint32Array(pairs.length);
  for (let at = 0; at < pairs.length; at += 2) { const a = pairs[at], b = pairs[at + 1]; to[next[a]] = b; link[next[a]++] = at / 2; to[next[b]] = a; link[next[b]++] = at / 2; }
  const order = Uint32Array.from({ length: count }, (_, at) => at).sort((a, b) => all.links[b] - all.links[a] || a - b);
  return { ...all, count, at: new Map(all.ids.map((id, at) => [id, at])), start, to, link, order, looks: looksOf(all.codes.map((code) => ({ code }))), short: all.names.map((name, at) => { const kind = all.codes[all.type[at]]; return shortName({ name, type: all.types[all.type[at]], ...(kind && { code: { kind } }) }); }) };
}

/** Where something in code is written comes only with the thing itself. */
export const thingAt = (graph: Graph, one: number): Thing => { const kind = graph.codes[graph.type[one]]; return { id: graph.ids[one], name: graph.names[one], type: graph.types[graph.type[one]], links: graph.links[one], datasetCount: graph.datasets[one].length, ...(kind && { code: { kind, file: null, line: null } }) }; };

/** How many connections away from one, up to `most`. 255 for what is farther. */
export function stepsFrom({ count, start, to }: Graph, from: number, most: number): Uint8Array {
  const far = new Uint8Array(count).fill(255), turn = [from];
  far[from] = 0;
  for (const one of turn) if (far[one] < most) for (let at = start[one]; at < start[one + 1]; at++) if (far[to[at]] === 255) { far[to[at]] = far[one] + 1; turn.push(to[at]); }
  return far;
}
