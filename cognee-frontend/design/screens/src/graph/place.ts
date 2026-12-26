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

export interface Label { id: string; x: number; y: number; name: string }

/** The names that fit without covering another one. What comes first goes first. */
export function namesThatFit(wanted: (Label & { size: number })[], wide: number, high: number): Label[] {
  const taken: { left: number; right: number; top: number; bottom: number }[] = [], shown: Label[] = [];
  for (const { id, x, y, name, size } of wanted) {
    // Letters of other scripts are about twice as wide.
    const half = [...name].reduce((sum, letter) => sum + (letter > "\u2e80" ? 13 : 7), 0) / 2 + 3, line = y + size + 14;
    const box = { left: x - half, right: x + half, top: line - 13, bottom: line + 5 };
    if (box.left < 0 || box.right > wide || box.top < 0 || box.bottom > high) continue;
    if (taken.some((one) => one.left < box.right && one.right > box.left && one.top < box.bottom && one.bottom > box.top)) continue;
    taken.push(box);
    shown.push({ id, x, y: line, name });
  }
  return shown;
}
