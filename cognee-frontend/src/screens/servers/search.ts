import type { CodePlace, ConversationPage, SearchFound, SearchProblem, SearchServer, SearchTurn, Write } from "@cognee-ui/screens";
import { fetchPipelineSettings, type PipelineSettings } from "@/modules/configuration/pipelineSettings";
import { localInstance } from "@/modules/instances/localInstance";
import { withPicture } from "./mcp";
import { ask, asked, problemOf, type Asked } from "./ask";
import { routeOf } from "./sessions";

interface AskedBody { conversationId: string | null; turn: SearchTurn }
interface TalkBody {
  dataset: { id: string; name: string } | null;
  entries: { kind: string; id: string; at: string; question: string; answer: string; found: SearchFound | null; writes: Write[] }[];
  hasEarlier: boolean;
}

const BY_CODE: Record<string, SearchProblem> = { input_too_long: "tooLong", no_answer: "noAnswer" };

/** A 409 is "off" where conversations are read, and a mistake of the page where one asks. */
function failed({ status, code }: Extract<Asked<never>, { ok: false }>, conflict: "off" | "unknown"): { ok: false; problem: SearchProblem } {
  const named = code === undefined ? undefined : BY_CODE[code];
  return { ok: false, problem: named ?? problemOf(status, { 403: "notAllowed", 404: "gone", 409: conflict }) };
}

const readSettings = () => asked(() => fetchPipelineSettings(localInstance));
/** Without the sources of an answer, for somebody who switched them off. */
const shown = (found: SearchFound, settings: PipelineSettings | null): SearchFound => (
  found.way === "answer" && settings?.includeReferences === false ? { ...found, sourcesOff: true } : found
);

const turnOf = (turn: SearchTurn, settings: PipelineSettings | null): SearchTurn => ({
  ...turn, found: shown(turn.found, settings), writes: (turn.writes ?? []).map((one) => ({ ...one, source: withPicture(one.source) })),
});

export const searchServer: SearchServer = {
  async ask({ datasetId, question, way, talkId }, signal) {
    const settings = await readSettings();
    if (!settings.ok) return failed(settings, "unknown");
    const answer = await ask<AskedBody>("POST", "/v1/conversations/ask", { datasetId, question, way, conversationId: talkId, results: settings.body?.topK ?? null }, signal);
    if (!answer.ok) return failed(answer, "unknown");
    const { conversationId, turn } = answer.body;
    return { ok: true, value: { talkId: conversationId, turn: turnOf(turn, settings.body) } };
  },
  async talks(after) {
    const query = new URLSearchParams({ begunIn: "search", range: "all", ...(after !== null && { after }) });
    const answer = await ask<ConversationPage>("GET", `/v1/conversations?${query}`);
    if (!answer.ok) return failed(answer, "off");
    return { ok: true, value: { talks: answer.body.conversations.map(({ id, title, lastAt, waits }) => ({ id, title: title ?? "…", lastAt, waits })), hasMore: answer.body.hasMore } };
  },
  async open(talkId) {
    const [settings, answer] = await Promise.all([readSettings(), ask<TalkBody>("GET", routeOf(talkId))]);
    if (!answer.ok) return failed(answer, "off");
    if (!settings.ok) return failed(settings, "unknown");
    const { dataset, entries, hasEarlier } = answer.body;
    const turns = entries.filter(({ kind }) => kind === "asked").map(({ id, question, at, answer: text, found, writes }): SearchTurn => turnOf(
      // Asked elsewhere, in a conversation that was begun here: what it was answered from is not known.
      { id, question, at, found: found ?? { way: "answer", answer: text || null, passages: null, partly: false }, writes }, settings.body,
    ));
    return { ok: true, value: { id: talkId, dataset, turns, hasEarlier } };
  },
  async codeOf(datasetId, file) {
    const answer = await ask<CodePlace[]>("GET", `/v1/datasets/${datasetId}/code?${new URLSearchParams({ file })}`);
    return answer.ok ? { ok: true, value: answer.body } : failed(answer, "unknown");
  },
  async decide(writeId, yes) {
    const [settings, answer] = await Promise.all([readSettings(), ask<SearchTurn>("POST", `/v1/conversations/writes/${writeId}/decide`, { yes })]);
    if (!answer.ok) return failed(answer, "unknown");
    // It is done, and only the wish for no sources is not known.
    return { ok: true, value: turnOf(answer.body, settings.ok ? settings.body : null) };
  },
};
