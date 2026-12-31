// Where every thing stands and in which group. Pure and without chance, so that the same graph always gives the same picture.
// It compares a thing only with those near to it, so the work grows with the graph and not with its square.

export interface Group { x: number; y: number; r: number; count: number; /** Small pieces that are connected with nothing else. */ loose: boolean }
export interface Laid { x: Float32Array; y: Float32Array; group: Uint8Array; groups: Group[] }

interface Net { count: number; start: Uint32Array; to: Uint32Array; weight: Float64Array; own: Float64Array }

function netOf(count: number, pairs: ArrayLike<number>): Net {
  const degree = new Uint32Array(count + 1);
  for (let at = 0; at < pairs.length; at += 2) if (pairs[at] !== pairs[at + 1]) { degree[pairs[at]]++; degree[pairs[at + 1]]++; }
  const start = new Uint32Array(count + 1);
  for (let one = 0; one < count; one++) start[one + 1] = start[one] + degree[one];
  const next = start.slice(), to = new Uint32Array(start[count]);
  for (let at = 0; at < pairs.length; at += 2) { const a = pairs[at], b = pairs[at + 1]; if (a !== b) { to[next[a]++] = b; to[next[b]++] = a; } }
  return { count, start, to, weight: new Float64Array(to.length).fill(1), own: new Float64Array(count) };
}

/** Moves each one to the neighbours it belongs to most, until nobody moves (the first half of the Louvain method). */
function gather({ count, start, to, weight, own }: Net): { of: Uint32Array; many: number } {
  const of = Uint32Array.from({ length: count }, (_, at) => at), strength = new Float64Array(count);
  let all = 0;
  for (let one = 0; one < count; one++) { let sum = own[one]; for (let at = start[one]; at < start[one + 1]; at++) sum += weight[at]; strength[one] = sum; all += sum; }
  const total = strength.slice(), near = new Float64Array(count), seen: number[] = [];
  for (let round = 0, moved = count; round < 20 && moved > count / 500; round++) {
    moved = 0;
    for (let one = 0; one < count; one++) {
      const was = of[one];
      seen.length = 0;
      for (let at = start[one]; at < start[one + 1]; at++) { const other = of[to[at]]; if (near[other] === 0) seen.push(other); near[other] += weight[at]; }
      total[was] -= strength[one];
      let best = was, most = near[was] - (total[was] * strength[one]) / all;
      for (const other of seen) { const gain = near[other] - (total[other] * strength[one]) / all; if (gain > most + 1e-9) { most = gain; best = other; } }
      for (const other of seen) near[other] = 0;
      total[best] += strength[one];
      if (best !== was) { of[one] = best; moved++; }
    }
  }
  const names = new Map<number, number>();
  for (let one = 0; one < count; one++) { if (!names.has(of[one])) names.set(of[one], names.size); of[one] = names.get(of[one])!; }
  return { of, many: names.size };
}

function together(net: Net, of: Uint32Array, many: number): Net {
  const links = Array.from({ length: many }, () => new Map<number, number>()), own = new Float64Array(many);
  for (let one = 0; one < net.count; one++) {
    own[of[one]] += net.own[one];
    for (let at = net.start[one]; at < net.start[one + 1]; at++) { const a = of[one], b = of[net.to[at]]; if (a === b) own[a] += net.weight[at]; else links[a].set(b, (links[a].get(b) ?? 0) + net.weight[at]); }
  }
  const start = new Uint32Array(many + 1);
  links.forEach((map, at) => { start[at + 1] = start[at] + map.size; });
  return { count: many, start, to: Uint32Array.from(links.flatMap((map) => [...map.keys()])), weight: Float64Array.from(links.flatMap((map) => [...map.values()])), own };
}

/** As many groups as an eye takes in at once. */
export const mostGroups = (count: number) => Math.max(4, Math.min(24, Math.round(8 * Math.log10(Math.max(count, 10)) - 14)));

function groupsOf(net: Net): { of: Uint8Array; sizes: number[]; loose: number; between: Map<string, number> } {
  const { count, start, to } = net, piece = new Int32Array(count).fill(-1), pieces: number[] = [];
  for (let first = 0; first < count; first++) {
    if (piece[first] >= 0) continue;
    const turn = [first];
    piece[first] = pieces.length;
    for (let at = 0; at < turn.length; at++) for (let link = start[turn[at]]; link < start[turn[at] + 1]; link++) if (piece[to[link]] < 0) { piece[to[link]] = pieces.length; turn.push(to[link]); }
    pieces.push(turn.length);
  }
  const small = Math.max(8, count / 100), alone = (one: number) => pieces.length > 1 && pieces[piece[one]] < small;
  let level = net, of = Uint32Array.from({ length: count }, (_, at) => at);
  for (;;) {
    const { of: next, many } = gather(level);
    if (many === level.count) break;
    of = of.map((one) => next[one]);
    level = together(level, next, many);
  }
  const members = new Map<number, number>();
  for (let one = 0; one < count; one++) if (!alone(one)) members.set(of[one], (members.get(of[one]) ?? 0) + 1);
  const into = new Map([...members.keys()].map((id) => [id, id])), links = new Map([...members.keys()].map((id) => [id, new Map<number, number>()]));
  for (const id of members.keys()) for (let at = level.start[id]; at < level.start[id + 1]; at++) if (members.has(level.to[at])) links.get(id)!.set(level.to[at], level.weight[at]);
  // The smallest goes to the one it is connected with most, until there are few enough.
  while (members.size > mostGroups(count) || (members.size > 1 && Math.min(...members.values()) < small)) {
    const [least] = [...members].reduce((a, b) => (b[1] < a[1] ? b : a)), mine = links.get(least)!;
    const best = [...members.keys()].filter((id) => id !== least).map((id) => ({ id, pull: (mine.get(id) ?? 0) / Math.sqrt(members.get(id)!), size: members.get(id)! })).sort((a, b) => b.pull - a.pull || a.size - b.size)[0].id;
    members.set(best, members.get(best)! + members.get(least)!);
    members.delete(least);
    for (const [other, weight] of mine) { const theirs = links.get(other)!; theirs.delete(least); if (other !== best) { theirs.set(best, (theirs.get(best) ?? 0) + weight); links.get(best)!.set(other, theirs.get(best)!); } }
    links.delete(least);
    for (const [from, now] of into) if (now === least) into.set(from, best);
  }
  const inTurn = [...members].sort((a, b) => b[1] - a[1] || a[0] - b[0]).map(([id]) => id), place = new Map(inTurn.map((id, at) => [id, at]));
  const result = new Uint8Array(count), sizes = inTurn.map((id) => members.get(id)!);
  let rest = 0;
  for (let one = 0; one < count; one++) if (alone(one)) { result[one] = inTurn.length; rest++; } else result[one] = place.get(into.get(of[one])!)!;
  if (rest) sizes.push(rest);
  const between = new Map<string, number>();
  for (const [a, all] of links) for (const [b, weight] of all) if (place.get(a)! < place.get(b)!) between.set(`${place.get(a)} ${place.get(b)}`, weight);
  return { of: result, sizes, loose: rest ? inTurn.length : -1, between };
}

const ROOM = 1.3, TURN = Math.PI * (3 - Math.sqrt(5));

/** The groups as discs that do not lie on each other, the connected ones close. A little wider than high, as most windows are. */
function placeGroups(all: Group[], between: Map<string, number>): void {
  const pulls = [...between].map(([key, weight]) => { const [a, b] = key.split(" ").map(Number); return { a: all[a], b: all[b], force: Math.min(1, weight / Math.sqrt(all[a].count * all[b].count) * 4) }; });
  for (let round = 0; round < 600; round++) {
    const cool = 1 - round / 600;
    for (const one of all) { const pull = (one.loose ? 0.02 : 0.05) * (0.3 + 0.7 * cool); one.x -= one.x * pull; one.y -= one.y * pull * 1.15; }
    for (const { a, b, force } of pulls) { const x = b.x - a.x, y = b.y - a.y, far = Math.hypot(x, y) || 1, go = Math.max(0, far - a.r - b.r) / far * 0.05 * force * cool; a.x += x * go; a.y += y * go; b.x -= x * go; b.y -= y * go; }
    for (let turn = 0; turn < 3; turn++) for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
      const a = all[i], b = all[j], x = b.x - a.x || 0.01, y = b.y - a.y, far = Math.hypot(x, y), over = (a.r + b.r) * 1.07 + 1 - far;
      if (over > 0) { const share = b.r / (a.r + b.r), go = over / far * 0.8; a.x -= x * go * share; a.y -= y * go * share; b.x += x * go * (1 - share); b.y += y * go * (1 - share); }
    }
  }
}

/** In more than these the dots are drawn too small for it to be seen. */
const FEW = 400;
/** Moves the things of a group apart until none lies on another and a name fits between most of them. `half`: how far each one reaches. */
function clear(x: Float32Array, y: Float32Array, group: Uint8Array, half: ArrayLike<number>): void {
  // The fewer there are, the more of the picture is free for their names.
  const gap = Math.min(2.2, Math.max(0.6, 12 / Math.sqrt(x.length) - 0.6));
  for (let round = 0, moved = true; round < 200 && moved; round++) {
    moved = false;
    for (let one = 0; one < x.length; one++) for (let other = one + 1; other < x.length; other++) {
      if (group[one] !== group[other]) continue;
      const need = half[one] + half[other] + gap;
      const dx = x[other] - x[one], dy = y[other] - y[one], far = Math.hypot(dx, dy);
      if (far >= need - 0.01) continue;
      // Two on the very same spot have no direction of their own.
      const same = far < 1e-3, go = (need - far) / 2, goX = go * (same ? Math.cos(other) : dx / far), goY = go * (same ? Math.sin(other) : dy / far);
      x[one] -= goX; y[one] -= goY; x[other] += goX; y[other] += goY;
      moved = true;
    }
  }
}

export function lay(count: number, pairs: ArrayLike<number>): Laid {
  const x = new Float32Array(count), y = new Float32Array(count);
  if (!count) return { x, y, group: new Uint8Array(0), groups: [] };
  const net = netOf(count, pairs), { of: group, sizes, loose, between } = groupsOf(net), broad = Math.sqrt(sizes.reduce((a, b) => a + b) / sizes.length) * 2.2;
  const groups = sizes.map((many, at): Group => ({ x: Math.cos(at * TURN) * Math.sqrt(at) * broad * 1.1, y: Math.sin(at * TURN) * Math.sqrt(at) * broad, r: ROOM * Math.sqrt(many) + 1.5, count: many, loose: at === loose }));
  placeGroups(groups, between);
  const degree = (one: number) => net.start[one + 1] - net.start[one];
  // The most connected begin in the middle of their group, and small pieces beside each other.
  const order = Uint32Array.from({ length: count }, (_, at) => at);
  if (loose < 0) order.sort((a, b) => degree(b) - degree(a) || a - b); else order.sort((a, b) => (group[a] === loose && group[b] === loose ? a - b : degree(b) - degree(a) || a - b));
  const filled = groups.map(() => 0);
  for (const one of order) { const { x: gx, y: gy } = groups[group[one]], at = filled[group[one]]++, far = ROOM * Math.sqrt(at + 0.3); x[one] = gx + Math.cos(at * TURN) * far; y[one] = gy + Math.sin(at * TURN) * far; }
  const CELL = 3.4, rounds = count > 12_000 ? 130 : count > 3_000 ? 190 : 300, mx = new Float32Array(count), my = new Float32Array(count), size = new Float32Array(count);
  for (let one = 0; one < count; one++) size[one] = Math.min(2.6, 0.8 + Math.sqrt(degree(one)) * 0.16);
  const far = groups.map(({ x: gx, y: gy, r }) => Math.max(Math.abs(gx), Math.abs(gy)) + r * 1.2).reduce((a, b) => Math.max(a, b)), wide = Math.ceil((2 * far) / CELL) + 3;
  const cellOf = new Uint32Array(count), begin = new Uint32Array(wide * wide + 1), inside = new Uint32Array(count), sx = new Float32Array(count), sy = new Float32Array(count);
  for (let round = 0; round < rounds; round++) {
    const cool = 1 - round / rounds, step = 1.3 * cool + 0.04;
    begin.fill(0);
    for (let one = 0; one < count; one++) { const cell = (Math.floor((y[one] + far) / CELL) + 1) * wide + Math.floor((x[one] + far) / CELL) + 1; cellOf[one] = cell; begin[cell + 1]++; }
    for (let cell = 0; cell < wide * wide; cell++) begin[cell + 1] += begin[cell];
    const put = begin.slice();
    for (let one = 0; one < count; one++) { const at = put[cellOf[one]]++; inside[at] = one; sx[at] = x[one]; sy[at] = y[one]; }
    for (let one = 0; one < count; one++) {
      const px = x[one], py = y[one], { x: gx, y: gy, r } = groups[group[one]], out = Math.hypot(px - gx, py - gy) / r;
      let fx = (gx - px) * 0.012 * (1 + 6 * out ** 6), fy = (gy - py) * 0.012 * (1 + 6 * out ** 6);
      for (let row = -wide; row <= wide; row += wide) for (let at = begin[cellOf[one] + row - 1]; at < begin[cellOf[one] + row + 2]; at++) {
        const dx = px - sx[at], dy = py - sy[at], square = dx * dx + dy * dy;
        if (square > CELL * CELL || inside[at] === one) continue;
        const other = inside[at], push = square < 1e-6 ? 0 : (0.75 * size[one] * size[other]) / (square + 0.05);
        if (square < 1e-6) { fx += Math.cos(one); fy += Math.sin(one); } else { fx += dx * push; fy += dy * push; }
      }
      for (let at = net.start[one]; at < net.start[one + 1]; at++) {
        const other = net.to[at], dx = x[other] - px, dy = y[other] - py, share = (group[one] === group[other] ? 0.34 : 0.004) / Math.sqrt(Math.min(degree(one), degree(other)) + 0.5);
        fx += dx * share; fy += dy * share;
      }
      mx[one] = fx; my[one] = fy;
    }
    for (let one = 0; one < count; one++) {
      const long = Math.hypot(mx[one], my[one]), go = long > step ? step / long : 1, { x: gx, y: gy, r } = groups[group[one]];
      let nx = x[one] + mx[one] * go - gx, ny = y[one] + my[one] * go - gy;
      const out = Math.hypot(nx, ny), edge = r - 0.4;
      if (out > edge) { nx *= edge / out; ny *= edge / out; }
      x[one] = gx + nx; y[one] = gy + ny;
    }
  }
  // As far as the largest corner of each reaches when it is drawn (`sizeOf`).
  if (count <= FEW) { const most = Math.max(1, ...Array.from({ length: count }, (_, one) => degree(one))); clear(x, y, group, Array.from({ length: count }, (_, one) => 1.25 * (0.26 + 0.6 * Math.sqrt(degree(one) / most)))); }
  // Connected things have drawn together, so the groups can come closer too.
  const was = groups.map(({ x: gx, y: gy }) => ({ x: gx, y: gy }));
  for (const one of groups) one.r = 0;
  for (let one = 0; one < count; one++) { const mine = groups[group[one]]; mine.r = Math.max(mine.r, Math.hypot(x[one] - mine.x, y[one] - mine.y) + 1.2); }
  placeGroups(groups, between);
  for (let one = 0; one < count; one++) { const at = group[one]; x[one] += groups[at].x - was[at].x; y[one] += groups[at].y - was[at].y; }
  return { x, y, group, groups };
}
