export interface Spot { x: number; y: number }

/** Puts what is connected close together and the rest apart. The same graph always gives the same picture. From 0 to 1. */
export function placeAll(ids: string[], links: { from: string; to: string }[]): Map<string, Spot> {
  const at = new Map(ids.map((id, index) => [id, index]));
  const pairs = links.flatMap(({ from, to }) => { const a = at.get(from), b = at.get(to); return a === undefined || b === undefined || a === b ? [] : [[a, b] as const]; });
  const spots = ids.map((_, index) => { const far = Math.sqrt(index + 0.5), turn = index * 2.4; return { x: Math.cos(turn) * far, y: Math.sin(turn) * far }; });
  const wish = 1.6, busy = spots.map(() => 0);
  for (const [a, b] of pairs) { busy[a]++; busy[b]++; }
  for (let round = 0; round < 220; round++) {
    const step = 0.9 * (1 - round / 220) + 0.02, moves = spots.map(({ x, y }) => ({ x: -x * 0.05, y: -y * 0.08 }));
    for (let a = 0; a < spots.length; a++) for (let b = a + 1; b < spots.length; b++) {
      const x = spots[a].x - spots[b].x, y = spots[a].y - spots[b].y, square = x * x + y * y + 0.01, push = (wish * wish * Math.sqrt((1 + busy[a]) * (1 + busy[b]))) / square / 2;
      moves[a].x += x * push; moves[a].y += y * push; moves[b].x -= x * push; moves[b].y -= y * push;
    }
    for (const [a, b] of pairs) {
      const x = spots[a].x - spots[b].x, y = spots[a].y - spots[b].y, pull = Math.sqrt(x * x + y * y) / wish / 4 / Math.sqrt(Math.min(busy[a], busy[b]));
      moves[a].x -= x * pull; moves[a].y -= y * pull; moves[b].x += x * pull; moves[b].y += y * pull;
    }
    spots.forEach((spot, index) => { const { x, y } = moves[index], long = Math.sqrt(x * x + y * y) || 1, go = Math.min(long, step) / long; spot.x += x * go; spot.y += y * go; });
  }
  const xs = spots.map(({ x }) => x), ys = spots.map(({ y }) => y), left = Math.min(...xs), top = Math.min(...ys), wide = Math.max(...xs) - left || 1, high = Math.max(...ys) - top || 1;
  return new Map(ids.map((id, index) => [id, ids.length === 1 ? { x: 0.5, y: 0.5 } : { x: (spots[index].x - left) / wide, y: (spots[index].y - top) / high }]));
}

export interface Dot { id: string; x: number; y: number; size: number }
export interface Label { id: string; x: number; y: number; name: string }
interface Box { left: number; right: number; top: number; bottom: number }

const covers = (box: Box, { x, y, size }: Dot) => Math.hypot(x - Math.min(box.right, Math.max(box.left, x)), y - Math.min(box.bottom, Math.max(box.top, y))) < size + 1;
const meet = (one: Box, box: Box) => one.left < box.right && one.right > box.left && one.top < box.bottom && one.bottom > box.top;

/**
 * The names that cover neither another one nor the dot of something else. What comes first goes first.
 * Each may stand below its dot, above it or beside it. `must`: "dots" may cover dots where there is no better place, "any" is what somebody points at or has open and is shown anyway.
 */
export function namesThatFit(wanted: (Dot & { name: string; must?: "dots" | "any" })[], dots: Dot[], wide: number, high: number, /** Where something else stands in front of the picture. */ behind: Box[] = []): Label[] {
  const taken: Box[] = [...behind], shown: Label[] = [];
  for (const { id, x, y, name, size, must } of wanted) {
    // Letters of other scripts are about twice as wide.
    const half = [...name].reduce((sum, letter) => sum + (letter > "\u2e80" ? 13 : 7), 0) / 2 + 3, beside = size + half + 2;
    const places = [{ x, y: y + size + 14 }, { x, y: y - size - 6 }, { x: x + beside, y: y + 4 }, { x: x - beside, y: y + 4 }].map((at) => ({ ...at, box: { left: at.x - half, right: at.x + half, top: at.y - 13, bottom: at.y + 5 } }));
    const inside = places.filter(({ box }) => box.left >= 0 && box.right <= wide && box.top >= 0 && box.bottom <= high);
    const free = inside.filter(({ box }) => !taken.some((one) => meet(one, box)));
    const hidden = ({ box }: { box: Box }) => dots.filter((dot) => dot.id !== id && covers(box, dot)).length, best = free.map((at) => ({ at, count: hidden(at) })).sort((a, b) => a.count - b.count)[0];
    const place = best && (must || best.count === 0) ? best.at : must === "any" ? inside[0] ?? places[0] : null;
    if (!place) continue;
    taken.push(place.box);
    shown.push({ id, x: place.x, y: place.y, name });
  }
  return shown;
}
