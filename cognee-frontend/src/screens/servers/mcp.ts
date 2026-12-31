import type { Called, Checked, McpAdminServer, McpAnswer, McpCard, McpProblem, McpServer, McpSource, McpWish, Tried } from "@cognee-ui/screens";
import { BASE_PATH, withBasePath } from "@/utils/withBasePath";
import { ask, problemOf, type Asked } from "./ask";

const ROUTE = "/v1/integrations/mcp";
const CODES: Record<string, McpProblem> = {
  no_answer: "noAnswer", not_mcp: "notMcp", refused: "refused", wrong_key: "wrongKey", no_tools: "noTools", tool_fails: "toolFails", cannot_keep: "cannotKeep",
};

function failed({ status, code }: Extract<Asked<never>, { ok: false }>): { ok: false; problem: McpProblem } {
  return { ok: false, problem: (code && CODES[code]) || problemOf(status, { 403: "notAllowed", 404: "gone" }) };
}
async function send<Value>(method: string, path: string, body?: unknown): Promise<McpAnswer<Value>> {
  const answer = await ask<Value>(method, `${ROUTE}${path}`, body);
  return answer.ok ? { ok: true, value: answer.body } : failed(answer);
}
async function done(method: string, path: string, body?: unknown): Promise<McpAnswer<null>> {
  const answer = await send<unknown>(method, path, body);
  return answer.ok ? { ok: true, value: null } : answer;
}

/** The picture is an address of the server, and the pages may be served under a path. */
export const withPicture = <Thing extends { image: string | null }>(thing: Thing): Thing => ({ ...thing, image: thing.image && withBasePath(thing.image) });
/** A new picture is a data address and has no path. */
const toWish = (wish: McpWish): McpWish => ({ ...wish, image: wish.image?.startsWith("/") ? wish.image.slice(BASE_PATH.length) : wish.image });

/** The browser goes to the service, and nothing on the page goes on meanwhile. */
function leave(address: string): Promise<never> {
  window.location.assign(address);
  return new Promise(() => {});
}
const sourceRoute = (id: string) => `/sources/${encodeURIComponent(id)}`;
const accountRoute = (id: string) => `/cards/${encodeURIComponent(id)}/account`;

/** For administrators of the server. */
export const mcpAdminServer: McpAdminServer = {
  async list() {
    const answer = await send<{ sources: McpSource[]; teams: { id: string; name: string }[] }>("GET", "/sources");
    if (!answer.ok) return answer;
    const sources = answer.value.sources.map((one) => ({ ...withPicture(one), pending: one.pending && withPicture(one.pending) }));
    return { ok: true, value: { ...answer.value, sources } };
  },
  tools: (id) => send<Checked | null>("GET", `${sourceRoute(id)}/tools`),
  async check(id, wish, key, imageRemoved) {
    const answer = await send<{ id: string; leave: string | null; image: string | null; checked: Checked }>("POST", "/sources/check", { id, wish: toWish(wish), key, imageRemoved });
    if (!answer.ok) return answer;
    return answer.value.leave ? leave(answer.value.leave) : { ok: true, value: withPicture({ id: answer.value.id, image: answer.value.image, checked: answer.value.checked }) };
  },
  call: (id, tool, values) => send<Called>("POST", `${sourceRoute(id)}/call`, { tool, values }),
  tryOut: (id, bring) => send<Tried[]>("POST", `${sourceRoute(id)}/try`, bring),
  save: (id, wish) => done("PUT", sourceRoute(id), toWish(wish)),
  drop: (id) => done("DELETE", `${sourceRoute(id)}/pending`),
  turn: (id, on) => done("PUT", `${sourceRoute(id)}/on`, { on }),
  remove: (id) => done("DELETE", sourceRoute(id)),
};

export const mcpServer: McpServer = {
  async cards() {
    const answer = await send<{ cards: McpCard[]; administers: boolean; mayWrite: boolean }>("GET", "/cards");
    return answer.ok ? { ok: true, value: { ...answer.value, cards: answer.value.cards.map(withPicture) } } : answer;
  },
  async connect(id, reach, key) {
    const answer = await send<{ leave: string | null }>("POST", accountRoute(id), { reach, key });
    if (!answer.ok) return answer;
    return answer.value.leave ? leave(answer.value.leave) : { ok: true, value: null };
  },
  change: (id, reach) => done("PUT", accountRoute(id), { reach }),
  end: (id) => done("DELETE", accountRoute(id)),
};
