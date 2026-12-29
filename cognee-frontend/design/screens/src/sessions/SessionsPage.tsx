import { Badge, Button, cn, Loading, Notice, SearchInput, Select } from "@cognee-ui/core";
import { useState, type ComponentType, type ReactNode } from "react";
import { useTranslations } from "use-intl";
import { STAYS } from "../shell/stays";
import { useAnswer, useApp } from "../shell/context";
import { useAgo, useFresh } from "../shell/time";
import { ConversationView } from "./ConversationView";
import { PERIODS, type Conversation, type ConversationPage, type ConversationProblem, type ConversationServer, type Period } from "./types";

/** Where the list and the open conversation have their place. `open` is null while none is open. */
export interface SessionsLayoutProps { list: ReactNode; open: ReactNode | null; /** Whether there is one to choose. */ any: boolean; /** There is none at all in the period, so that nothing will stand beside the list. */ none: boolean }
export interface SessionsPageProps { server: ConversationServer; /** From the address, `/sessions/<id>`. */ openId: string | null; Layout?: ComponentType<SessionsLayoutProps> }

export function SessionsPage({ server, openId, Layout = SessionsBeside }: SessionsPageProps) {
  const t = useTranslations("sessions"), { go } = useApp();
  const [period, setPeriod] = useState<Period>("30d"), [tool, setTool] = useState<string | null>(null), [find, setFind] = useState("");
  const [older, setOlder] = useState<ConversationPage | null>(null), [busy, setBusy] = useState(false), [problem, setProblem] = useState<ConversationProblem | null>(null);
  const wish = { period, tool, find: find.trim() }, { answer, retry, look } = useAnswer(() => server.list({ ...wish, after: null }), JSON.stringify(wish));
  useFresh(look);
  const first = answer?.ok ? answer.value : null, narrowed = tool !== null || wish.find !== "";
  // One that was used again meanwhile stands at the top, and not in its old place too.
  const all = [...(first?.conversations ?? []), ...(older?.conversations ?? [])].filter((one, at, both) => both.findIndex(({ id }) => id === one.id) === at);
  const change = (then: () => void) => { setOlder(null); setProblem(null); then(); };
  async function more() {
    setBusy(true); setProblem(null);
    const next = await server.list({ ...wish, after: all.at(-1)?.id ?? null });
    setBusy(false);
    if (next.ok) setOlder({ ...next.value, conversations: [...(older?.conversations ?? []), ...next.value.conversations] }); else setProblem(next.problem);
  }
  const list = (
    <section aria-label={t("title")} className="grid content-start gap-3">
      <SearchInput aria-label={t("find")} placeholder={t("find")} value={find} onChange={(event) => change(() => setFind(event.target.value))} />
      <div className="flex flex-wrap gap-2">
        <Select aria-label={t("period")} value={period} onChange={(value) => change(() => setPeriod(value))} options={PERIODS.map((value) => ({ value, label: t(`periods.${value}`) }))} />
        {(tool !== null || (first?.tools.length ?? 0) > 1) && <Select aria-label={t("tool")} value={tool ?? "-"} onChange={(value) => change(() => setTool(value === "-" ? null : value))} options={[{ value: "-", label: t("allTools") }, ...[...new Set([...(first?.tools ?? []), ...(tool ? [tool] : [])])].map((value) => ({ value, label: value }))]} />}
      </div>
      {!answer ? <Loading>{t("loading")}</Loading> : !answer.ok ? <Notice tone="danger" action={answer.problem !== "off" && <Button onClick={retry}>{t("retry")}</Button>}>{t(`problems.${answer.problem}`)}</Notice>
        : all.length === 0 ? <div className="rounded-card border border-line bg-surface px-5 py-10 text-center"><h2 className="text-heading">{t(narrowed ? "noneFound" : period === "all" ? "empty" : "emptyPeriod")}</h2>{!narrowed && <p className="mx-auto mt-1 max-w-md text-control text-muted">{t("emptyNote")}</p>}</div> : (
          <>
            <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">{all.map((one) => <li key={one.id}><Row one={one} here={one.id === openId} /></li>)}</ul>
            {problem && <Notice tone="danger">{t(`problems.${problem}`)}</Notice>}
            {(older ?? first)?.hasMore && <Button className="justify-self-center" busy={busy} onClick={() => void more()}>{t("more")}</Button>}
          </>
        )}
    </section>
  );
  const open = openId && <ConversationView key={openId} server={server} id={openId} onGone={() => { change(look); go("/sessions"); }} />;
  return (
    <div className="mx-auto grid max-w-6xl gap-5">
      <header className={cn(openId && "max-lg:sr-only")}><h1 className="text-title">{t("title")}</h1><p className="mt-1 max-w-prose text-control text-muted">{t("note")} {t("whoSees")}</p></header>
      <Layout list={list} open={open || null} any={all.length > 0} none={first !== null && all.length === 0 && !narrowed} />
    </div>
  );
}

function Row({ one, here }: { one: Conversation; here: boolean }) {
  const t = useTranslations("sessions"), ago = useAgo(), { Link } = useApp();
  return (
    <Link href={`/sessions/${encodeURIComponent(one.id)}`} aria-current={here ? "page" : undefined} className={cn("block min-h-11 px-4 py-3", here && "bg-selected text-on-selected")}>
      <span className="line-clamp-2 break-words text-control font-semibold">{one.title ?? t("untitled")}</span>
      <span className={cn("mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-caption", !here && "text-muted")}><span className="min-w-0 break-words">{[one.tool ?? t("unknownTool"), ago(one.lastAt)].join(" · ")}</span><StateBadge state={one.state} />{!!one.waits && <Badge tone="warning">{t("waits")}</Badge>}</span>
    </Link>
  );
}

export function StateBadge({ state }: { state: Conversation["state"] }) {
  const t = useTranslations("sessions.states");
  return state === "done" ? null : <Badge tone={state === "failed" ? "danger" : "success"}>{t(state)}</Badge>;
}

/** The list stays, and what is open stands beside it. In a narrow window one of them has all the room. */
export function SessionsBeside({ list, open, any, none }: SessionsLayoutProps) {
  const t = useTranslations("sessions");
  return (
    <div className={cn("grid items-start gap-6", (open || !none) && "lg:grid-cols-[20rem_minmax(0,1fr)]")}>
      <div className={cn((open || !none) && STAYS, open && "max-lg:hidden")}>{list}</div>
      {open ?? (any && <p className="rounded-card border border-dashed border-line-strong px-6 py-14 text-center text-control text-muted max-lg:hidden">{t("choose")}</p>)}
    </div>
  );
}
