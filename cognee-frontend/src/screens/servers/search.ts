import type { ConversationPage, SearchFound, SearchProblem, SearchServer, SearchTurn } from "@cognee-ui/screens";
import { fetchPipelineSettings } from "@/modules/configuration/pipelineSettings";
import { localInstance } from "@/modules/instances/localInstance";
import { ask, asked, problemOf, type Asked } from "./ask";
import { routeOf } from "./sessions";

interface AskedBody { conversationId: string | null; turn: SearchTurn }
interface TalkBody {
  dataset: { id: string; name: string } | null;
  entries: { kind: string; id: string; at: string; question: string; answer: string; found: SearchFound | null }[];
  hasEarlier: boolean;
}

const BY_CODE: Record<string, SearchProblem> = { input_too_long: "tooLong", no_answer: "noAnswer" };

/** A 409 is "off" where conversations are read, and a mistake of the page where one asks. */
function failed({ status, code }: Extract<Asked<never>, { ok: false }>, conflict: "off" | "unknown"): { ok: false; problem: SearchProblem } {
  const named = code === undefined ? undefined : BY_CODE[code];
  return { ok: false, problem: named ?? problemOf(status, { 403: "notAllowed", 404: "gone", 409: conflict }) };
}

export const searchServer: SearchServer = {
  async ask({ datasetId, question, way, talkId }, signal) {
    const settings = await asked(() => fetchPipelineSettings(localInstance));
    if (!settings.ok) return failed(settings, "unknown");
    const answer = await ask<AskedBody>("POST", "/v1/conversations/ask", { datasetId, question, way, conversationId: talkId, results: settings.body?.topK ?? null }, signal);
    return answer.ok ? { ok: true, value: { talkId: answer.body.conversationId, turn: answer.body.turn } } : failed(answer, "unknown");
  },
  async talks(after) {
    const query = new URLSearchParams({ begunIn: "search", range: "all", ...(after !== null && { after }) });
    const answer = await ask<ConversationPage>("GET", `/v1/conversations?${query}`);
    if (!answer.ok) return failed(answer, "off");
    return { ok: true, value: { talks: answer.body.conversations.map(({ id, title, lastAt }) => ({ id, title: title ?? "…", lastAt })), hasMore: answer.body.hasMore } };
  },
  async open(talkId) {
    const answer = await ask<TalkBody>("GET", routeOf(talkId));
    if (!answer.ok) return failed(answer, "off");
    const { dataset, entries, hasEarlier } = answer.body;
    const turns = entries.filter(({ kind }) => kind === "asked").map(({ id, question, at, answer: text, found }): SearchTurn => (
      // Asked elsewhere, in a conversation that was begun here: what it was answered from is not known.
      { id, question, at, found: found ?? { way: "answer", answer: text || null, passages: null, partly: false } }
    ));
    return { ok: true, value: { id: talkId, dataset, turns, hasEarlier } };
  },
};
