import { Avatar, Badge, Button, cn, Input, Loading, Notice, Textarea } from "@cognee-ui/core";
import { useId, useState } from "react";
import { useTranslations } from "use-intl";
import { useAnswer, useApp } from "../shell/context";
import { linkButton } from "../shell/link-button";
import { SERVER_PAGES } from "../shell/server-pages";
import { useFresh } from "../shell/time";
import type { Home, Standing, StartAnswer, StartProblem, StartServer } from "./types";

export interface WaitingProps { server: StartServer }
export interface HomeProps { server: Pick<StartServer, "home">; teamId: string }

export const loadProblem = (problem: StartProblem) => (problem === "alreadyAsked" ? "unknown" : problem);

export function useStanding(server: StartServer) {
  const { answer, retry, look, show } = useAnswer(() => server.standing(), "standing");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<StartProblem | null>(null);
  const tLoad = useTranslations("loadProblems");
  useFresh(look);
  async function run(ask: () => Promise<StartAnswer<Standing>>) {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const result = await ask();
    setBusy(false);
    if (result.ok) show(result); else setProblem(result.problem);
  }
  return {
    standing: answer?.ok ? answer.value : null, outside: { failed: answer && !answer.ok ? tLoad(loadProblem(answer.problem)) : null, retry, ready: !!answer?.ok }, busy, problem,
    askAgain: (message: string) => run(() => server.askAgain(message.trim() || null)), askToJoin: (teamId: string) => run(() => server.askToJoin(teamId)),
    createTeam: (name: string) => run(() => server.createTeam(name.trim())),
  };
}
export type StandingState = ReturnType<typeof useStanding>;

export function Problem({ state }: { state: Pick<StandingState, "problem"> }) {
  const t = useTranslations("start");
  return state.problem && <Notice tone="danger">{t(`problems.${state.problem}`)}</Notice>;
}

/** The refusal in full, and the way to ask again. */
export function AskAgain({ state, standing }: { state: StandingState; standing: Standing }) {
  const t = useTranslations("start");
  const [message, setMessage] = useState("");
  const id = useId();
  return (
    <form className="grid gap-4" onSubmit={(event) => { event.preventDefault(); void state.askAgain(message); }}>
      <p className="break-words border-l-2 border-line-strong pl-3 text-body">{standing.reason ?? t("noReason")}</p>
      <div className="grid gap-1.5">
        <label htmlFor={id} className="text-control font-semibold">{t("message")}</label>
        <Textarea id={id} rows={3} value={message} placeholder={t("messageExample")} onChange={(event) => setMessage(event.target.value)} />
      </div>
      <Problem state={state} />
      <Button type="submit" variant="primary" busy={state.busy} className="justify-self-start">{t("askAgain")}</Button>
    </form>
  );
}

/** An administrator in no team: on a new server nobody else could make the first one, or let anybody in. Whether other teams exist is not always told, so none is called the first. */
export function FirstTeam({ state, standing }: { state: StandingState; standing: Standing }) {
  const t = useTranslations("start");
  const { Link } = useApp();
  const [name, setName] = useState("");
  const id = useId();
  const names = useTranslations("settings"), [accounts, ...others] = SERVER_PAGES.map(({ id: page, href }) => ({ href, name: names(page) })), toServer = [accounts, { href: "/connections/everybody", name: t("toConnections") }, ...others];
  return (
    <div className="grid gap-6">
      <form className="grid gap-4 rounded-card border border-line bg-surface p-4" onSubmit={(event) => { event.preventDefault(); void state.createTeam(name); }}>
        <div className="grid gap-1.5"><label htmlFor={id} className="text-control font-semibold">{t("teamName")}</label><Input id={id} required maxLength={80} value={name} placeholder={t("teamNameExample")} onChange={(event) => setName(event.target.value)} /></div>
        <Problem state={state} />
        <Button type="submit" variant="primary" busy={state.busy} disabled={!name.trim()} className="justify-self-start">{t("createTeam")}</Button>
      </form>
      <nav aria-label={t("serverTitle")} className="grid gap-3">
        <div><p className="text-control font-semibold">{t("serverTitle")}</p><p className="text-control text-muted">{t("serverNote")}</p></div>
        <div className="flex flex-wrap gap-2">{toServer.map(({ href, name }) => <Link key={href} href={href} className={linkButton(false)}>{name}</Link>)}</div>
      </nav>
      {standing.openTeams.length > 0 && <div className="grid gap-3"><p className="text-control font-semibold">{t("orJoin")}</p><JoinTeams state={{ ...state, problem: null }} standing={standing} /></div>}
    </div>
  );
}

export function JoinTeams({ state, standing, onWithdraw }: { state: Pick<StandingState, "busy" | "problem" | "askToJoin">; standing: Pick<Standing, "openTeams">; /** Takes back a request that waits. */ onWithdraw?: (teamId: string) => void }) {
  const t = useTranslations("start");
  if (standing.openTeams.length === 0) return <p className="text-control text-muted">{t("noOpenTeams")}</p>;
  return (
    <div className="grid gap-3">
      <Problem state={state} />
      <ul aria-label={t("openTeams")} className="divide-y divide-line rounded-card border border-line bg-surface">
        {standing.openTeams.map(({ id, name, asked }) => (
          <li key={id} className="flex min-h-16 flex-wrap items-center gap-3 px-4 py-2.5">
            <Avatar kind="team" name={name} />
            <span className="min-w-0 flex-1 basis-32 break-words text-control font-medium">{name}</span>
            {asked === "waiting" ? <><Badge tone="warning">{t("joinWaiting")}</Badge>{onWithdraw && <Button aria-label={t("withdrawNamed", { team: name })} disabled={state.busy} onClick={() => onWithdraw(id)}>{t("withdraw")}</Button>}</> : <>
              {asked === "rejected" && <Badge tone="danger">{t("joinRejected")}</Badge>}
              <Button aria-label={t("joinNamed", { team: name })} disabled={state.busy} onClick={() => void state.askToJoin(id)}>{t("join")}</Button>
            </>}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function useHome({ server, teamId }: HomeProps) {
  const { answer, retry, look } = useAnswer(() => server.home(teamId), `home ${teamId}`);
  useFresh(look);
  return { home: answer?.ok ? answer.value : null, failed: answer && !answer.ok ? answer.problem : null, retry };
}

export function HomeFailed({ failed, retry }: { failed: StartProblem | null; retry: () => void }) {
  const t = useTranslations("start"), tLoad = useTranslations("loadProblems");
  return failed ? <><h1 className="sr-only">{t("failedTitle")}</h1><Notice tone="danger" action={<Button onClick={retry}>{t("retry")}</Button>}>{tLoad(loadProblem(failed))}</Notice></> : <Loading>{t("loading")}</Loading>;
}

/** Which team this is, who leads it and what the person may do in it. */
export function TeamLine({ home }: { home: Home }) {
  const t = useTranslations("start"), level = useTranslations("team.levels");
  const { Link } = useApp();
  return (
    <p className="text-body text-muted">
      {t("teamLine", { count: home.team.memberCount, owner: home.team.ownerEmail, level: level(home.level) })}{" "}
      <Link href="/team/members" className="inline-flex min-h-11 min-w-11 items-center font-semibold text-foreground underline underline-offset-4 xl:min-h-0">{t("seeTeam")}</Link>
    </p>
  );
}

export function SharedList({ home, className }: { home: Home; className?: string }) {
  const t = useTranslations("start"), level = useTranslations("datasets.levels");
  const { Link } = useApp();
  return (
    <section className={cn("grid content-start gap-2", className)}>
      <div className="flex items-center gap-3">
        <h2 className="flex-1 text-heading">{t("yourDatasets")}</h2>
        {home.datasets.length > 0 && <Link href="/datasets" className="flex min-h-11 min-w-11 items-center justify-end text-control font-semibold underline underline-offset-4">{t("seeAll")}</Link>}
      </div>
      {home.datasets.length === 0 ? <p className="rounded-card border border-line bg-surface px-4 py-8 text-control text-muted">{t(home.level === "read" ? "nothingReader" : "nothing")}</p> : (
        <ul aria-label={t("yourDatasets")} className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
          {home.datasets.slice(0, 5).map(({ id, name, ownerEmail, isYours, level: may, documentCount }) => (
            <li key={id}>
              <Link href={`/datasets/${id}`} className="flex min-h-16 items-center gap-3 px-4 py-2.5 hover:bg-sunken">
                <span className="min-w-0 flex-1"><span className="block break-words text-control font-medium">{name}</span><span className="block break-words text-caption text-muted">{t("datasetLine", { owner: isYours ? t("you") : ownerEmail, count: documentCount })}</span></span>
                <Badge>{level(may)}</Badge>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
