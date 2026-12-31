import type { TypeLook } from "../look";

// Draws dots and lines with the graphics card. The places go there once; moving around only changes four numbers, so it does not matter how many there are.

export interface Camera { x: number; y: number; /** Pixels for one step in the graph. */ zoom: number }
/** What stands out: hidden, faint, as always, connected with the open one, the open one. */
export const GONE = 0, FAINT = 1, PLAIN = 2, LIT = 3, OPEN = 4;
export interface Inks { person: string; agent: string; system: string; line: string; surface: string; foreground: string; primary: string }

/** How large a dot is on the screen, half of it. The same sum stands in the shader. */
export const sizeOf = (weight: number, zoom: number, least: number) => Math.max(least + 3.4 * weight, Math.min(14, zoom * (0.26 + 0.6 * weight)));

const DOTS = `#version 300 es
in vec2 at; in float weight; in vec3 look; in vec2 mark;
uniform vec2 middle, room; uniform float zoom, ratio, least, turn, shown[32];
out float half_, state, ring, open; flat out vec2 kind;
void main() {
  state = mark.x; kind = look.xy; ring = mark.y;
  float size = max(least + 3.4 * weight, min(14., zoom * (.26 + .6 * weight)));
  if (state > 3.5) size = max(size, 6.) + 1.; else if (state > 2.5) size = max(size, 3.5);
  open = state > 2.5 ? 1. : shown[int(look.z)];
  half_ = size;
  bool now = turn > .5 ? state > 2.5 : state <= 2.5;
  vec2 p = (at - middle) * zoom / (room * .5);
  gl_Position = !now || state < .5 || open < .02 ? vec4(2., 2., 0., 1.) : vec4(p.x, -p.y, 0., 1.);
  gl_PointSize = (size * 1.28 + 3.) * 2. * ratio;
}`;
const DOT = `#version 300 es
precision highp float;
in float half_, state, ring, open; flat in vec2 kind;
uniform vec3 inks[4]; uniform vec3 surface, front; out vec4 ink;
void main() {
  vec2 p = (gl_PointCoord * 2. - 1.) * (half_ * 1.28 + 3.);
  float far = kind.y < .5 ? length(p) - half_ : kind.y < 1.5 ? max(abs(p.x), abs(p.y)) - half_ * .89 : kind.y < 2.5 ? (abs(p.x) + abs(p.y) - half_ * 1.25) * .7071 : max(p.y - half_ * .89, .8635 * abs(p.x) - .5044 * (p.y + half_ * 1.25));
  bool hollow = kind.x > 3.5;
  float edge = state > 3.5 ? 2.2 : !hollow && ring > .5 && half_ > 2.5 ? 1.4 : half_ > 3. ? .9 : 0.;
  float whole = 1. - smoothstep(-.5, .6, far - edge), inner = 1. - smoothstep(-.5, .5, far);
  // Of what is hollow only the edge is drawn, and it stays a dot where it is small.
  float rim = min(1.8, half_ * .45);
  vec3 filled = hollow ? mix(surface, front, smoothstep(-rim - .5, -rim + .5, far)) : inks[int(min(kind.x, 3.))];
  vec3 colour = mix(state > 3.5 || (ring > .5 && !hollow) ? front : surface, filled, inner);
  float strong = state < 1.5 ? .16 : 1.;
  float all = whole * strong * open;
  if (all < .004) discard;
  ink = vec4(colour * all, all);
}`;
const LINES = `#version 300 es
in vec2 corner; in vec4 ends; in vec3 mark;
uniform vec2 middle, room; uniform float zoom, turn, strength, shown[32];
out float alpha; out float lit;
void main() {
  vec2 a = (ends.xy - middle) * zoom, b = (ends.zw - middle) * zoom, way = b - a;
  float far = max(length(way), .001);
  lit = mark.x > 2.5 ? 1. : 0.;
  float wide = lit > .5 ? 1.8 : 1.;
  vec2 p = mix(a, b, corner.x) + vec2(-way.y, way.x) / far * corner.y * wide * .5;
  bool now = turn > .5 ? lit > .5 : lit < .5, across = mark.y != mark.z;
  float open = min(shown[int(mark.y)], shown[int(mark.z)]);
  alpha = lit > .5 ? .85 : strength * open * (across ? .4 : 1.) * (mark.x < 1.5 ? .18 : 1.) * clamp(140. / far, .3, 1.);
  gl_Position = !now || mark.x < .5 || alpha < .004 ? vec4(2., 2., 0., 1.) : vec4(p.x / room.x * 2., -p.y / room.y * 2., 0., 1.);
}`;
const LINE = `#version 300 es
precision mediump float;
in float alpha, lit; uniform vec3 line, bright; out vec4 ink;
void main() { ink = vec4(mix(line, bright, lit) * alpha, alpha); }`;

function build(gl: WebGL2RenderingContext, vertex: string, fragment: string): { use: WebGLProgram; at: (name: string) => WebGLUniformLocation | null } {
  const use = gl.createProgram()!;
  for (const [kind, text] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) { const part = gl.createShader(kind)!; gl.shaderSource(part, text); gl.compileShader(part); gl.attachShader(use, part); }
  gl.linkProgram(use);
  if (!gl.getProgramParameter(use, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getAttachedShaders(use)?.map((one) => gl.getShaderInfoLog(one)).join(" ") ?? "");
  const known = new Map<string, WebGLUniformLocation | null>();
  return { use, at: (name) => { if (!known.has(name)) known.set(name, gl.getUniformLocation(use, name)); return known.get(name)!; } };
}
/** Hex digits, as the tokens are written, as three numbers from 0 to 1. A build shortens six of them to three where it can. */
export const parts = (colour: string) => { const digits = colour.trim().slice(1), whole = digits.length < 6 ? [...digits].map((one) => one + one).join("") : digits; return [0, 2, 4].map((at) => parseInt(whole.slice(at, at + 2), 16) / 255); };

export interface Things { x: Float32Array; y: Float32Array; /** From 0 to 1. */ weight: Float32Array; /** How the type of each looks. */ look: (one: number) => TypeLook; group: ArrayLike<number>; /** In more than one dataset. */ ring: ArrayLike<number>; pairs: ArrayLike<number> }

/** Null where the browser cannot do it. */
export function painter(canvas: HTMLCanvasElement, { x, y, weight, look, group, ring, pairs }: Things) {
  const gl = canvas.getContext("webgl2", { alpha: true, antialias: false, premultipliedAlpha: true });
  if (!gl) return null;
  const count = x.length, many = pairs.length / 2, dots = build(gl, DOTS, DOT), lines = build(gl, LINES, LINE);
  const buffer = (data: ArrayBufferView<ArrayBuffer>, how: number = gl.STATIC_DRAW) => { const made = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, made); gl.bufferData(gl.ARRAY_BUFFER, data, how); return made; };
  const field = (use: WebGLProgram, name: string, size: number, kind: number = gl.FLOAT, each = 0) => { const at = gl.getAttribLocation(use, name); gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, size, kind, false, 0, 0); if (each) gl.vertexAttribDivisor(at, each); };
  const places = new Float32Array(count * 2), looks = new Uint8Array(count * 4), marks = new Uint8Array(count * 2), ends = new Float32Array(many * 4), lineMarks = new Uint8Array(many * 4);
  for (let one = 0; one < count; one++) {
    places[one * 2] = x[one]; places[one * 2 + 1] = y[one];
    const { colour, shape } = look(one);
    looks[one * 4] = colour; looks[one * 4 + 1] = shape; looks[one * 4 + 2] = group[one];
    marks[one * 2] = PLAIN; marks[one * 2 + 1] = ring[one];
  }
  for (let one = 0; one < many; one++) { const a = pairs[one * 2], b = pairs[one * 2 + 1]; ends.set([x[a], y[a], x[b], y[b]], one * 4); lineMarks[one * 4] = PLAIN; lineMarks[one * 4 + 1] = group[a]; lineMarks[one * 4 + 2] = group[b]; }
  const dotFields = gl.createVertexArray(), lineFields = gl.createVertexArray();
  gl.bindVertexArray(dotFields);
  const held = [buffer(places)]; field(dots.use, "at", 2);
  held.push(buffer(weight as Float32Array<ArrayBuffer>)); field(dots.use, "weight", 1);
  held.push(buffer(looks)); { const at = gl.getAttribLocation(dots.use, "look"); gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, 3, gl.UNSIGNED_BYTE, false, 4, 0); }
  const markBuffer = buffer(marks, gl.DYNAMIC_DRAW); held.push(markBuffer); field(dots.use, "mark", 2, gl.UNSIGNED_BYTE);
  gl.bindVertexArray(lineFields);
  held.push(buffer(new Float32Array([0, -1, 1, -1, 0, 1, 1, 1]))); field(lines.use, "corner", 2);
  held.push(buffer(ends)); field(lines.use, "ends", 4, gl.FLOAT, 1);
  const lineBuffer = buffer(lineMarks, gl.DYNAMIC_DRAW); held.push(lineBuffer); { const at = gl.getAttribLocation(lines.use, "mark"); gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, 3, gl.UNSIGNED_BYTE, false, 4, 0); gl.vertexAttribDivisor(at, 1); }
  gl.bindVertexArray(null);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  return {
    /** What stands out, for each thing. A connection shows as much as the fainter of its two ends, and is lit when it is named. */
    mark(states: ArrayLike<number>, lit: ReadonlySet<number>) {
      for (let one = 0; one < count; one++) marks[one * 2] = states[one];
      for (let one = 0; one < many; one++) lineMarks[one * 4] = lit.has(one) ? LIT : Math.min(states[pairs[one * 2]], states[pairs[one * 2 + 1]], lit.size ? FAINT : PLAIN);
      gl.bindBuffer(gl.ARRAY_BUFFER, markBuffer); gl.bufferSubData(gl.ARRAY_BUFFER, 0, marks);
      gl.bindBuffer(gl.ARRAY_BUFFER, lineBuffer); gl.bufferSubData(gl.ARRAY_BUFFER, 0, lineMarks);
    },
    dress({ person, agent, system, line, surface, foreground, primary }: Inks) {
      gl.useProgram(dots.use); gl.uniform3fv(dots.at("inks"), [person, agent, system, line].flatMap(parts)); gl.uniform3fv(dots.at("surface"), parts(surface)); gl.uniform3fv(dots.at("front"), parts(foreground));
      gl.useProgram(lines.use); gl.uniform3fv(lines.at("line"), parts(line)); gl.uniform3fv(lines.at("bright"), parts(primary));
    },
    draw({ x: mx, y: my, zoom }: Camera, wide: number, high: number, ratio: number, least: number, shown: Float32Array) {
      if (canvas.width !== Math.round(wide * ratio) || canvas.height !== Math.round(high * ratio)) { canvas.width = Math.round(wide * ratio); canvas.height = Math.round(high * ratio); }
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      for (const { use, at } of [lines, dots]) { gl.useProgram(use); gl.uniform2f(at("middle"), mx, my); gl.uniform2f(at("room"), wide, high); gl.uniform1f(at("zoom"), zoom); gl.uniform1fv(at("shown"), shown); }
      gl.uniform1f(dots.at("ratio"), ratio); gl.uniform1f(dots.at("least"), least);
      gl.useProgram(lines.use);
      // Far away thousands of lines would be one grey patch.
      gl.uniform1f(lines.at("strength"), Math.min(0.62, 0.16 + zoom * 0.035));
      for (const turn of [0, 1]) {
        gl.useProgram(lines.use); gl.uniform1f(lines.at("turn"), turn); gl.bindVertexArray(lineFields); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, many);
        gl.useProgram(dots.use); gl.uniform1f(dots.at("turn"), turn); gl.bindVertexArray(dotFields); gl.drawArrays(gl.POINTS, 0, count);
      }
      gl.bindVertexArray(null);
    },
    end() { for (const one of held) gl.deleteBuffer(one); gl.deleteProgram(dots.use); gl.deleteProgram(lines.use); gl.deleteVertexArray(dotFields); gl.deleteVertexArray(lineFields); },
  };
}
export type Painter = NonNullable<ReturnType<typeof painter>>;
