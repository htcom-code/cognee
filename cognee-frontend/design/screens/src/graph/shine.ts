import type { GraphView } from "./types";

/** What lights up in the picture in place of what is open: a stop of the look around, or what an answer was made from. All the looks of the graph understand it. */
export interface Shine {
  /** Marked like an open thing. */
  open: string | null;
  /** "near": what `open` is connected with. Null leaves all as they are. */
  bright: "near" | { type: string } | string[] | null;
  /** "open": the connections of `open`. "between": those between the bright ones. */
  lines: "open" | "between" | "none" | { from: string; to: string };
  /** The picture goes to the bright ones. Otherwise all of it is in sight. */
  goes: boolean;
  /** Tells the direction of the lit connections. */
  arrows?: boolean;
  /** A dot goes once along each lit connection, and once more for each new number. */
  passes?: number;
}
/** Lights up what an answer was made from. */
export const usedShine = (ids: string[], passes?: number): Shine => ({ open: null, bright: ids, lines: "between", goes: true, passes });

export const nearOf = (id: string, links: GraphView["links"]): Set<string> => new Set([id, ...links.flatMap(({ from, to }) => from === id ? [to] : to === id ? [from] : [])]);
/** The bright ones among those in the picture. */
export function brightOf({ things, links }: GraphView, { open, bright }: Shine): Set<string> | null {
  if (bright === null) return null;
  if (bright === "near") return open === null ? null : nearOf(open, links);
  const known = things.filter(({ id, type, code }) => Array.isArray(bright) ? bright.includes(id) : !code && type === bright.type).map(({ id }) => id);
  return known.length ? new Set(known) : null;
}
