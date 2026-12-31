import type { CodeKind, GraphView, Thing } from "./types";

/** `colour`: 0 to 2 are the three colours, then these two. `shape`: a circle, a square, a diamond, a triangle. */
export interface TypeLook { colour: number; shape: number }
export const QUIET = 3, HOLLOW = 4;
const CODE_SHAPES: Record<CodeKind, number> = { symbol: 0, file: 1, outside: 2, route: 3 };

/** The nine types with the most things look different: three colours, each in three shapes. The others are quiet circles. Code takes none of the nine: its shapes are hollow. */
export function looksOf(types: { code?: CodeKind | null }[]): TypeLook[] {
  let nth = 0;
  return types.map(({ code }) => {
    if (code) return { colour: HOLLOW, shape: CODE_SHAPES[code] };
    const at = nth++;
    return at < 9 ? { colour: at % 3, shape: Math.floor(at / 3) } : { colour: QUIET, shape: 0 };
  });
}
export const lookOf = (types: GraphView["types"], type: string, code?: CodeKind): TypeLook => code ? looksOf([{ code }])[0] : looksOf(types)[types.findIndex((one) => one.name === type && !one.code)] ?? { colour: QUIET, shape: 0 };

/** The outline of a shape, as large to the eye in each. */
export function outline(shape: number, x: number, y: number, size: number): string {
  const half = size * 0.89, far = size * 1.25;
  return shape === 0 ? `M${x - size} ${y}a${size} ${size} 0 1 0 ${2 * size} 0a${size} ${size} 0 1 0 ${-2 * size} 0z`
    : shape === 1 ? `M${x - half} ${y - half}h${2 * half}v${2 * half}h${-2 * half}z`
    : shape === 2 ? `M${x} ${y - far}L${x + far} ${y}L${x} ${y + far}L${x - far} ${y}z`
    : `M${x} ${y - far}L${x + far} ${y + half}L${x - far} ${y + half}z`;
}

/** The end of a long name in code: the file without its folders, the function without its file. An address and a package have no shorter one, and a heading stays as somebody wrote it. */
export function shortName({ name, type, code }: Pick<Thing, "name" | "type"> & { code?: { kind: CodeKind } }): string {
  if (code?.kind === "file") return name.split("/").at(-1) || name;
  if (code?.kind === "symbol" && type !== "section" && !/\s/.test(name)) return name.split(/[/.#]|::/).at(-1) || name;
  return name;
}
