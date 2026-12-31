import { useRef, useState } from "react";
import { useApp } from "../shell/context";
import type { Bring, Called, Checked, McpAdminServer, McpAnswer, McpProblem, McpSource, McpTool, McpWish, Tried } from "./types";

export const PARTS = ["server", "login", "tools", "bring"] as const;
export type Part = (typeof PARTS)[number];

/** Whether the tool only reads, as far as anybody has said so. */
export const onlyReads = ({ name, reads }: McpTool, { saidReads }: McpWish) => reads ?? saidReads.includes(name);
/** With "read" a tool that may change something cannot be used. */
export const isAllowed = (tool: McpTool, wish: McpWish) => wish.reach === "write" || onlyReads(tool, wish);

const picked = (path: string | null) => path !== "";
export function isWhole(bring: Bring): boolean {
  const { list, read, pick } = bring, { more } = list;
  return Boolean(list.tool && read.tool && read.idParam) && [list.idAt, list.titleAt, list.changedAt, read.textAt].every(picked) && (more.how !== "skip" || !!more.skipParam) && (more.how !== "mark" || (!!more.markParam && !!more.markAt)) && (!pick || [pick.tool, pick.idAt, pick.nameAt, pick.param].every(Boolean));
}
const toolsOf = (bring: Bring | null) => bring ? [bring.list.tool, bring.read.tool, bring.pick?.tool].filter((one): one is string => !!one) : [];

const wishOf = ({ name, image, address, signIn, whose, teamId, reach, asks, tools, saidReads, bring }: McpWish): McpWish => ({ name, image, address, signIn, whose, teamId, reach, asks, tools, saidReads, bring });
/** What goes to the server. The team stays in the form, so that it is there again for who goes back to one account for the team. */
const sent = (wish: McpWish): McpWish => wish.whose === "each" ? { ...wish, teamId: null } : wish;
/** What the owner of the tools most likely wants, as long as nothing was chosen: all that may be used and delete nothing, and the suggestion where its tools only read. */
const begin = (wish: McpWish, { tools, suggest }: Checked): McpWish => wish.tools.length ? wish : { ...wish, tools: tools.filter((one) => isAllowed(one, wish) && !one.deletes).map(({ name }) => name), bring: suggest && toolsOf(suggest).every((name) => tools.find((one) => one.name === name)?.reads) ? suggest : null };

/** What is written for one data source and not saved yet. `before` is what was offered there the last time, and `returned` what came of a sign-in somebody left for. */
export function useMcpForm({ server, source, before, returned, onSaved }: { server: McpAdminServer; source: McpSource | null; before: Checked | null; returned: McpProblem | null; onSaved: (name: string) => void }) {
  const { teamId } = useApp();
  const [wish, setWish] = useState<McpWish>(() => {
    const first = wishOf(source?.pending ?? source ?? { name: "", image: null, address: "", signIn: "browser", whose: "team", teamId, reach: "read", asks: true, tools: [], saidReads: [], bring: null });
    return before ? begin(first, before) : first;
  });
  /** Set as soon as the server keeps something of it. */
  const [id, setId] = useState(source?.id ?? null), [kept, setKept] = useState(source !== null && source.pending !== null);
  const [key, setKey] = useState(""), [checked, setChecked] = useState(before), [tried, setTried] = useState<Tried[] | null>(null), [needsTry, setNeedsTry] = useState(source === null || source.state === "draft" || source.pending !== null);
  const [busy, setBusy] = useState<"check" | "try" | "save" | null>(null), [problem, setProblem] = useState<{ at: "check" | "try" | "save"; problem: McpProblem } | null>(returned && { at: "check", problem: returned });
  const [imageRemoved, setImageRemoved] = useState(false), /** Counts how often somebody has changed the picture here. */ images = useRef(0), /** What was chosen for writing, while only reading is allowed. */ forWriting = useRef<string[] | null>(null);
  const set = (change: Partial<McpWish>) => setWish((now) => ({ ...now, ...change }));
  /** Somewhere else, or as somebody else: what was seen there says nothing any more. */
  const moved = (change: Partial<McpWish>) => { set(change); setChecked(null); setTried(null); setProblem(null); };
  const tools = checked?.tools ?? [], gone = checked ? [...new Set([...wish.tools, ...toolsOf(wish.bring)])].filter((name) => !tools.some((one) => one.name === name)) : [];
  const used = tools.filter((one) => wish.tools.includes(one.name) && isAllowed(one, wish)), readers = tools.filter((one) => onlyReads(one, wish));
  const usable = (name: string) => readers.some((one) => one.name === name);
  const works: Record<Part, boolean> = {
    server: !!wish.name.trim() && /^https?:\/\/\S+$/.test(wish.address.trim()),
    login: checked !== null && (wish.whose === "each" || !!wish.teamId),
    tools: checked !== null && used.length > 0,
    bring: checked !== null && (wish.bring === null || (isWhole(wish.bring) && toolsOf(wish.bring).every(usable) && (!needsTry || !!tried?.length))),
  };
  const bring = (next: Bring | null) => { set({ bring: next }); setTried(null); setProblem(null); setNeedsTry(true); };
  async function check(): Promise<boolean> {
    setBusy("check"); setProblem(null);
    const before = images.current, said = await server.check(id, sent(wish), key, imageRemoved);
    setBusy(null);
    if (!said.ok) { setProblem({ at: "check", problem: said.problem }); return false; }
    const { checked: now, image } = said.value;
    setId(said.value.id); setKept(true); setChecked(now); setWish((old) => begin(images.current === before ? { ...old, image } : old, now));
    // Another address or another account may show something else, so what was tried before proves nothing.
    setTried(null); setNeedsTry(true);
    return true;
  }
  return {
    wish, id, key, checked, tried, busy, problem, tools, gone, used, readers, works, source, bring,
    set, moved, check, imageRemoved, setImage: (image: string | null) => { images.current++; setImageRemoved(image === null); set({ image }); }, setKey: (value: string) => { setKey(value); setChecked(null); setProblem(null); },
    ready: PARTS.every((one) => works[one]) && gone.length === 0,
    /** To write there or not decides which tools can be used. Those that were chosen for writing come back with it. The first time it is all that delete nothing. */
    setReach(reach: McpWish["reach"]) {
      if (reach === wish.reach) return;
      const reading = { ...wish, reach: "read" as const }, more = tools.filter((one) => !isAllowed(one, reading)).map(({ name }) => name);
      if (reach === "read") { forWriting.current = wish.tools.filter((name) => more.includes(name)); set({ reach, tools: wish.tools.filter((name) => !more.includes(name)) }); }
      else set({ reach, tools: [...new Set([...wish.tools, ...more.filter((name) => forWriting.current ? forWriting.current.includes(name) : !tools.find((one) => one.name === name)?.deletes)])] });
    },
    setTool: (name: string, on: boolean) => set({ tools: on ? [...wish.tools, name] : wish.tools.filter((one) => one !== name) }),
    sayReads: (name: string, on: boolean) => set({ saidReads: on ? [...wish.saidReads, name] : wish.saidReads.filter((one) => one !== name), tools: on ? [...new Set([...wish.tools, name])] : wish.reach === "read" ? wish.tools.filter((one) => one !== name) : wish.tools }),
    /** One in use whose accounts will not fit any more. */
    ends: source !== null && source.state !== "draft" && source.accounts > 0 && (wish.address.trim() !== source.address || wish.signIn !== source.signIn || wish.whose !== source.whose) ? source.accounts : 0,
    call: async (tool: string, values: Record<string, string>): Promise<McpAnswer<Called>> => id === null ? { ok: false, problem: "unknown" } : server.call(id, tool, values),
    /** Leaves nothing behind of what was not saved. One that was begun and opened again stays as it was begun. */
    async leave() { if (id !== null && source === null) await server.remove(id); else if (id !== null && kept && source?.state !== "draft") await server.drop(id); },
    async tryOut() {
      if (id === null || !wish.bring) return;
      setBusy("try"); setProblem(null); setTried(null);
      const said = await server.tryOut(id, wish.bring);
      setBusy(null);
      if (said.ok) setTried(said.value); else setProblem({ at: "try", problem: said.problem });
    },
    async save() {
      if (id === null) return;
      setBusy("save"); setProblem(null);
      const said = await server.save(id, { ...sent(wish), name: wish.name.trim(), address: wish.address.trim(), tools: used.map(({ name }) => name) });
      setBusy(null);
      if (said.ok) onSaved(wish.name.trim()); else setProblem({ at: "save", problem: said.problem });
    },
  };
}
export type McpForm = ReturnType<typeof useMcpForm>;
