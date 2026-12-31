import type { GraphAnswer, GraphServer, Thing } from "./types";

/** What the server calls the top folder of a repository. Nobody can read that as a name. */
const TOP = ".";

/** The same server, with words in place of the dot. Everything that shows a name comes through here. */
export function withTop(server: GraphServer, called: string): GraphServer {
  const named = <One extends Thing>(thing: One): One => {
    const { name, code } = thing, isTop = code?.kind === "file" && name === TOP;
    return isTop || code?.file === TOP ? { ...thing, ...(isTop && { name: called }), code: { ...code!, file: isTop ? null : code!.file === TOP ? called : code!.file } } : thing;
  };
  const then = async <Value>(asked: Promise<GraphAnswer<Value>>, change: (value: Value) => Value): Promise<GraphAnswer<Value>> => { const answer = await asked; return answer.ok ? { ok: true, value: change(answer.value) } : answer; };
  return {
    asked: (...which) => server.asked(...which),
    view: (...which) => then(server.view(...which), (view) => ({ ...view, things: view.things.map(named) })),
    find: (...which) => then(server.find(...which), (things) => things.map(named)),
    thing: (...which) => then(server.thing(...which), (told) => ({ ...told, thing: named(told.thing), connections: told.connections.map((one) => ({ ...one, thing: named(one.thing) })) })),
    path: (...which) => then(server.path(...which), (ways) => ways.map((way) => way.map((step) => ({ ...step, thing: named(step.thing) })))),
    all: (...which) => then(server.all(...which), (all) => ({ ...all, names: all.names.map((name, at) => (name === TOP && all.codes[all.type[at]] === "file" ? called : name)) })),
  };
}
