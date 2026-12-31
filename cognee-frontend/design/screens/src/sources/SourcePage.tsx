import { Button, ChoiceCards, Dialog, Loading, Notice, Select } from "@cognee-ui/core";
import { ArrowLeft } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useFormatter, useTranslations } from "use-intl";
import { ReadsOnly } from "../requests/ReadsOnly";
import { useAnswer, useApp } from "../shell/context";
import { ChooseParts } from "./ChooseParts";
import { LastTime } from "./LastTime";
import { Section, SourceMark, SourceState, useDay, useEvery, useFacts } from "./parts";
import { SlackLine } from "./SlackGuide";
import { SYNC_EVERY, type DataSource, type SourceAnswer, type SourceProblem, type Sources, type SourcesServer, type SyncReason } from "./types";

interface Props {
  server: SourcesServer;
  source: DataSource | null;
  /** The service can still be connected on this server. */
  mayAgain: boolean;
  /** An administrator took the service off the page. */
  hidden: boolean;
  /** Otherwise the page shows what there is, and only an own account can be ended. */
  mayWrite: boolean;
  /** Not the one a team has together. */
  own: boolean;
  /** The person may not do this any more. */
  onRefused: () => void;
  busy: boolean;
  /** The schedule of all accounts without one of their own. */
  usual: Sources["usual"];
  /** How many other accounts go with it. */
  followers: number;
  problem: SourceProblem | null;
  stillThere: boolean;
  /** Its sign, where the service is not one cognee brings along. */
  mark?: ReactNode;
  onConnect: (providerId: string) => void;
  onChanged: (all: Sources) => void;
  onEnded: (all: Sources, stillThere: boolean) => void;
}

/** One account: what comes from it, how often, where it goes, and the end of it. */
export function SourcePage(props: Props) {
  const t = useTranslations("sources"), { Link } = useApp(), { source } = props;
  return (
    <article className="mx-auto grid max-w-3xl gap-5">
      <Link href="/sources" className="flex min-h-11 items-center gap-2 justify-self-start text-control text-muted"><ArrowLeft aria-hidden className="size-4" />{t("back")}</Link>
      {source ? <Known {...props} source={source} /> : <><h1 className="text-title">{t("title")}</h1><Notice tone="warning">{t("problems.gone")}</Notice></>}
    </article>
  );
}

/** Reasons whose text says what to do on this page. */
const TODO = ["reconnect", "selectionGone", "limitReached"] as const;
const isTodo = (reason: SyncReason): reason is (typeof TODO)[number] => TODO.some((one) => one === reason);

function Known({ server, source, mayAgain, hidden, mayWrite, own, onRefused, usual, followers, busy: leaving, problem: notLeft, stillThere, mark, onConnect, onChanged, onEnded }: Props & { source: DataSource }) {
  const t = useTranslations("sources"), { Link } = useApp(), facts = useFacts(), day = useDay();
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<SourceProblem | null>(null), [ending, setEnding] = useState(false);
  const { provider, account, sync, ended, schedule, dataset, chosen } = source, name = provider.name, said = problem ?? notLeft, told = mayWrite || said !== "notAllowed" ? said : null;
  // Whoever may only read can still take back their own account.
  const mayEnd = !ended && (mayWrite || own);
  async function run(ask: () => Promise<SourceAnswer<Sources>>): Promise<boolean> {
    setBusy(true); setProblem(null);
    const answer = await ask();
    setBusy(false);
    if (answer.ok) onChanged(answer.value); else setProblem(answer.problem);
    if (!answer.ok && answer.problem === "notAllowed") onRefused();
    return answer.ok;
  }
  /** Of all accounts first, and then this one gives up its own. The first counts also when the second fails. */
  const makeUsual = () => void run(async () => {
    const all = await server.setUsual(schedule.everyMinutes);
    if (!all.ok) return all;
    onChanged(all.value);
    return server.schedule(source.id, { everyMinutes: schedule.everyMinutes, paused: false, asUsual: true });
  });
  const again = mayAgain && <Button busy={leaving} onClick={() => onConnect(provider.id)}>{t("again")}</Button>;
  const where = dataset && <p className="text-control">{t(ended ? "filled" : "into")} <Link href={`/datasets/${dataset.id}`} className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4 xl:min-h-0">{dataset.name}</Link></p>;
  return (
    <>
      <header className="flex flex-wrap items-start gap-3">
        {mark ?? <SourceMark provider={provider} />}
        <div className="min-w-0 flex-1 basis-60"><h1 className="break-words text-title">{name}</h1><p className="break-words text-control text-muted">{account ?? t("noAccount")}</p><p className="mt-2 flex flex-wrap items-center gap-2 text-control text-muted"><SourceState source={source} />{facts(source).join(" · ")}</p></div>
        {!ended && mayWrite && <Button variant="primary" busy={busy} disabled={sync.state === "syncing" || schedule.paused || chosen === 0} onClick={() => void run(() => server.sync(source.id))}>{t("syncNow")}</Button>}
      </header>
      {told && <Notice tone="danger">{t(`problems.${told}`)}</Notice>}
      {!mayWrite && <ReadsOnly>{t(mayEnd ? "readsOnlyStopped" : "readsOnlyAccount")}</ReadsOnly>}
      {stillThere && <Notice tone="warning">{t("stillThere", { name })}</Notice>}
      {ended ? (
        <>
          <Notice tone="warning" action={again}>{t(`ended.${ended.by ?? "unknown"}`, { name })}</Notice>
          {hidden && mayWrite && !mayAgain && <p className="text-control">{t("hiddenAgain")}</p>}
          {ended.dataDeletedAt ? <p className="text-control">{t("dataDeleted", { name, day: day(ended.dataDeletedAt) })}</p> : ended.dataDeletedAfter ? <p className="text-control">{t("dataWillBeDeleted", { name, day: day(ended.dataDeletedAfter) })}</p> : dataset && <p className="text-control">{t("dataStays")}</p>}
          {!ended.dataDeletedAt && where}
        </>
      ) : (
        <>
          {schedule.paused ? <Notice tone="info" action={mayWrite && <Button busy={busy} onClick={() => void run(() => server.schedule(source.id, { everyMinutes: schedule.everyMinutes, paused: false }))}>{t("resume")}</Button>}>{t("pausedNote")}</Notice>
            : sync.state === "partly" && sync.reason && sync.reason !== "readsOnly" && <Notice tone={sync.reason === "catchingUp" ? "info" : "warning"} action={sync.reason === "reconnect" && again}>{t(!mayWrite && isTodo(sync.reason) ? `reasonsRead.${sync.reason}` : `reasons.${sync.reason}`, { name })}</Notice>}
          {where}
          <LastTime source={source} />
          {provider.id === "slack" && <SlackLine server={server} />}
          {mayWrite && <Parts server={server} source={source} onChanged={onChanged} />}
          {mayWrite && <Often source={source} usual={usual?.everyMinutes ?? null} followers={followers} busy={busy} onChange={(wish) => void run(() => server.schedule(source.id, wish))} onMakeUsual={makeUsual} />}
          {mayEnd && <Section title={t("end")} note={t(mayWrite ? "endNote" : dataset ? "endRead" : "endReadEmpty")}><Button className="justify-self-start" onClick={() => setEnding(true)}>{t("end")}…</Button></Section>}
        </>
      )}
      {ending && mayEnd && <EndDialog source={source} server={server} mayDelete={mayWrite} onRefused={onRefused} onClose={() => setEnding(false)} onEnded={(all, left) => { setEnding(false); onEnded(all, left); }} />}
    </>
  );
}

function Parts({ server, source, onChanged }: { server: SourcesServer; source: DataSource; onChanged: (all: Sources) => void }) {
  const t = useTranslations("sources"), { answer, retry, look } = useAnswer(() => server.parts(source.id, null), `parts ${source.id}`);
  if (answer?.ok && answer.value === null) return <Section title={t("choose")} note={t("partsThere", { name: source.provider.name })} />;
  if (answer?.ok && answer.value?.parts.length === 0 && answer.value.chosen === null && answer.value.since === undefined) return <Section title={t("choose")} note={t("onlyAll")} />;
  return (
    <Section title={t("choose")} note={t("chooseNote")}>
      {!answer ? <Loading>{t("loading")}</Loading> : !answer.ok ? <Notice tone="danger" action={<Button onClick={retry}>{t("retry")}</Button>}>{t(`problems.${answer.problem}`)}</Notice>
        : answer.value && <ChooseParts key={JSON.stringify([answer.value.chosen, answer.value.since])} server={server} source={source} saved={answer.value} onSaved={(all) => { onChanged(all); look(); }} />}
    </Section>
  );
}

interface OftenProps { source: DataSource; /** Null when it comes only by pressing. */ usual: number | null; followers: number; busy: boolean; onChange: (wish: Parameters<SourcesServer["schedule"]>[1]) => void; onMakeUsual: () => void }

function Often({ source: { schedule }, usual, followers, busy, onChange, onMakeUsual }: OftenProps) {
  const t = useTranslations("sources"), every = useEvery(), format = useFormatter(), { everyMinutes, paused, nextAt, asUsual } = schedule;
  // One set elsewhere may lie between those offered here.
  const choices = [...new Set([...SYNC_EVERY, ...(everyMinutes === null ? [] : [everyMinutes])])].sort((a, b) => a - b);
  return (
    <Section title={t("often")} note={asUsual === null ? undefined : t("usual.note")}>
      <div className="flex flex-wrap items-center gap-3">
        <Select aria-label={t("often")} disabled={busy || paused} value={asUsual ? "usual" : String(everyMinutes ?? "hand")} onChange={(value) => onChange(value === "usual" ? { everyMinutes: usual, paused: false, asUsual: true } : { everyMinutes: value === "hand" ? null : Number(value), paused: false })}
          options={[...(asUsual === null ? [] : [{ value: "usual", label: t("usual.as", { every: every(usual) }) }]), ...choices.map((one) => ({ value: String(one), label: every(one) })), { value: "hand", label: t("byHand") }]} />
        {!paused && nextAt && <p className="flex-1 basis-40 text-control text-muted">{t("next", { at: format.dateTime(new Date(nextAt), { dateStyle: "medium", timeStyle: "short" }) })}</p>}
        {!paused && <Button variant="ghost" busy={busy} onClick={() => onChange({ everyMinutes, paused: true })}>{t("pause")}</Button>}
      </div>
      {asUsual === false && !paused && everyMinutes !== usual && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-control text-muted"><p className="min-w-0 flex-1 basis-60">{t("usual.onlyHere", { every: every(usual) })} {followers > 0 && t("usual.others", { count: followers })}</p><Button busy={busy} onClick={onMakeUsual}>{t("usual.make")}</Button></div>
      )}
    </Section>
  );
}

/** Without `mayDelete` there is nothing to choose: what came stays. */
function EndDialog({ source, server, mayDelete, onRefused, onClose, onEnded }: { source: DataSource; server: SourcesServer; mayDelete: boolean; onRefused: () => void; onClose: () => void; onEnded: (all: Sources, stillThere: boolean) => void }) {
  const t = useTranslations("sources"), [what, setWhat] = useState<"keep" | "delete">("keep"), [busy, setBusy] = useState(false), [problem, setProblem] = useState<SourceProblem | null>(null);
  const name = source.provider.name, syncing = source.sync.state === "syncing", deletes = mayDelete && what === "delete";
  async function go() {
    setBusy(true); setProblem(null);
    const answer = await server.end(source.id, deletes);
    if (answer.ok) return onEnded(answer.value.sources, answer.value.stillThere);
    setBusy(false); setProblem(answer.problem);
    if (answer.problem === "notAllowed") onRefused();
  }
  return (
    <Dialog title={t("endQuestion", { name })} closeLabel={t("close")} onClose={onClose} footer={<><Button onClick={onClose}>{t("cancel")}</Button><Button variant="danger" busy={busy} disabled={deletes && syncing} onClick={() => void go()}>{t(deletes ? "endDelete" : "end")}</Button></>}>
      <div className="grid gap-4">
        {problem && <Notice tone="danger">{t(`problems.${problem}`)}</Notice>}
        {!mayDelete ? <p className="text-body">{t(source.dataset ? "endRead" : "endReadEmpty")}</p> : source.dataset ? <ChoiceCards aria-label={t("endWhat")} value={what} onChange={setWhat} options={[{ value: "keep", label: t("keep"), note: t("keepNote") }, { value: "delete", label: t("deleteToo"), note: t("deleteTooNote", { name: source.dataset.name }) }]} /> : <p className="text-body">{t("endNote")}</p>}
        {deletes && syncing && <Notice tone="warning">{t("problems.syncing")}</Notice>}
      </div>
    </Dialog>
  );
}
