import { Badge, Button, cn, Loading, Notice, SearchInput, Select } from "@cognee-ui/core";
import { useRef, useState, type ComponentType, type ReactNode } from "react";
import { useTranslations } from "use-intl";
import { STAYS } from "../shell/stays";
import { useAnswer, useApp } from "../shell/context";
import { useAgo, useFresh } from "../shell/time";
import { ConversationView } from "./ConversationView";
import { UsageLine } from "./UsageLine";
import { PERIODS, type Conversation, type ConversationPage, type ConversationProblem, type ConversationServer, type ConversationSign, type Period } from "./types";

/** Where the list and the open conversation have their place. `open` is null while none is open. */
export interface SessionsLayoutProps { /** What was used, and how many conversations have something wrong. */ above: ReactNode; list: ReactNode; open: ReactNode | null; /** Whether there is one to choose. */ any: boolean; /** There is none at all in the period, so that nothing will stand beside the list. */ none: boolean }
export interface SessionsPageProps { server: ConversationServer; /** From the address, `/sessions/<id>`. */ openId: string | null; Layout?: ComponentType<SessionsLayoutProps> }

export function SessionsPage({ server, openId, Layout = SessionsBeside }: SessionsPageProps) {
  const t = useTranslations("sessions"), { go } = useApp();
  const [period, setPeriod] = useState<Period>("30d"), [tool, setTool] = useState<string | null>(null), [find, setFind] = useState(""), [sign, setSign] = useState<ConversationSign | null>(null);
  const [older, setOlder] = useState<ConversationPage | null>(null), [busy, setBusy] = useState(false), [problem, setProblem] = useState<ConversationProblem | null>(null);
  const wish = { period, tool, find: find.trim(), sign }, { answer, retry, look } = useAnswer(() => server.list({ ...wish, after: null }), JSON.stringify(wish));
  useFresh(look);
  const first = answer?.ok ? answer.value : null, narrowed = tool !== null || wish.find !== "" || sign !== null;
  // They are the same whatever else is wished for, so they stay while the list comes.
  const counted = useRef<{ period: Period; counts: ConversationPage["counts"] } | null>(null);
  if (first) counted.current = { period, counts: first.counts };
  const counts = counted.current?.period === period ? counted.current.counts : null;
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
  // Without a list nobody needs to hear a second time that the server is away.
  const above = (!answer || answer.ok) && (
    <>
      <UsageLine server={server} period={period} />
      {(counts?.all !== 0 || sign !== null) && <Signs period={period} counts={counts} sign={sign} onSign={(next) => change(() => setSign(next))} />}
    </>
  );
  const open = openId && <ConversationView key={openId} server={server} id={openId} onGone={() => { change(look); go("/sessions"); }} />;
  return (
    <div className="mx-auto grid max-w-6xl gap-5">
      <header className={cn(openId && "max-lg:sr-only")}><h1 className="text-title">{t("title")}</h1><p className="mt-1 max-w-prose text-control text-muted">{t("note")} {t("whoSees")}</p></header>
      <Layout above={above} list={list} open={open || null} any={all.length > 0} none={first !== null && all.length === 0 && !narrowed} />
    </div>
  );
}

/** How many conversations there are and in how many something went wrong. Each is pressed to see only those. */
function Signs({ period, counts, sign, onSign }: { period: Period; counts: ConversationPage["counts"] | null; sign: ConversationSign | null; onSign: (sign: ConversationSign | null) => void }) {
  const t = useTranslations("sessions"), name = t("signs.title", { period: t(`periods.${period}`) });
  return (
    <section aria-label={name} className="grid gap-2">
      <h2 className="text-control font-semibold">{name}</h2>
      <div className="grid grid-cols-3 gap-2">{([null, "failed", "low"] as const).map((one) => (
        <button key={one ?? "all"} type="button" aria-pressed={sign === one} onClick={() => onSign(one)} className={cn("flex min-h-11 min-w-0 cursor-pointer flex-col justify-between gap-x-3 rounded-card border px-3 py-2 text-left sm:flex-row sm:items-baseline sm:px-4 sm:py-3", sign === one ? "border-primary bg-selected text-on-selected" : "border-line bg-surface")}>
          <span className="min-w-0 text-caption sm:text-control">{t(`signs.${one ?? "all"}`)}</span><span className="text-heading tabular-nums">{counts?.[one ?? "all"] ?? "…"}</span>
        </button>
      ))}</div>
      <p className="text-caption text-muted">{t("signs.lowNote")}</p>
    </section>
  );
}

function Row({ one, here }: { one: Conversation; here: boolean }) {
  const t = useTranslations("sessions"), ago = useAgo(), { Link } = useApp();
  return (
    <Link href={`/sessions/${encodeURIComponent(one.id)}`} aria-current={here ? "page" : undefined} className={cn("block min-h-11 px-4 py-3", here && "bg-selected text-on-selected")}>
      <span className="line-clamp-2 break-words text-control font-semibold">{one.title ?? t("untitled")}</span>
      <span className={cn("mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-caption", !here && "text-muted")}><span className="min-w-0 break-words">{[one.tool ?? t("unknownTool"), ago(one.lastAt)].join(" · ")}</span><StateBadge state={one.state} />{!!one.waits && <Badge tone="warning">{t("waits")}</Badge>}{one.failed > 0 && <Badge tone="danger">{t("signs.failedTimes", { count: one.failed })}</Badge>}{one.low > 0 && <Badge tone="warning">{t("signs.lowMark")}</Badge>}</span>
    </Link>
  );
}

export function StateBadge({ state }: { state: Conversation["state"] }) {
  const t = useTranslations("sessions.states");
  return state === "done" ? null : <Badge tone={state === "failed" ? "danger" : "success"}>{t(state)}</Badge>;
}

/** The list stays, and what is open stands beside it. In a narrow window one of them has all the room. */
export function SessionsBeside({ above, list, open, any, none }: SessionsLayoutProps) {
  const t = useTranslations("sessions");
  return (
    <>
      <div className={cn("grid min-w-0 gap-4 empty:hidden", open && "max-lg:hidden")}>{above}</div>
      <div className={cn("grid items-start gap-6", (open || !none) && "lg:grid-cols-[20rem_minmax(0,1fr)]")}>
        <div className={cn((open || !none) && STAYS, open && "max-lg:hidden")}>{list}</div>
        {open ?? (any && <p className="rounded-card border border-dashed border-line-strong px-6 py-14 text-center text-control text-muted max-lg:hidden">{t("choose")}</p>)}
      </div>
    </>
  );
}
