import type { ConversationDetails, ConversationPage, ConversationProblem, ConversationServer } from "@cognee-ui/screens";
import { ask, problemOf, type Asked } from "./ask";

const failed = ({ status }: Extract<Asked<never>, { ok: false }>): { ok: false; problem: ConversationProblem } =>
  ({ ok: false, problem: problemOf(status, { 403: "notAllowed", 404: "gone", 409: "off" }) });

export const routeOf = (id: string) => `/v1/conversations/${encodeURIComponent(id)}`;

export const conversationServer: ConversationServer = {
  async list({ period, tool, find, after }) {
    const query = new URLSearchParams({ range: period, find, ...(tool !== null && { tool }), ...(after !== null && { after }) });
    const answer = await ask<ConversationPage>("GET", `/v1/conversations?${query}`);
    return answer.ok ? { ok: true, value: answer.body } : failed(answer);
  },
  async read(id) {
    const answer = await ask<ConversationDetails>("GET", routeOf(id));
    return answer.ok ? { ok: true, value: answer.body } : failed(answer);
  },
  async earlier(id, before) {
    const answer = await ask<ConversationDetails>("GET", `${routeOf(id)}?${new URLSearchParams({ before })}`);
    return answer.ok ? { ok: true, value: { entries: answer.body.entries, hasEarlier: answer.body.hasEarlier } } : failed(answer);
  },
  async remove(id) {
    const answer = await ask("DELETE", routeOf(id));
    return answer.ok ? { ok: true, value: null } : failed(answer);
  },
};
