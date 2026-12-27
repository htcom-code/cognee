import { Avatar, Badge, Button, Input, Loading, Notice } from "@cognee-ui/core";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslations } from "use-intl";
import { useAnswer, useApp } from "../shell/context";
import { useFresh } from "../shell/time";
import { JoinTeams, Problem } from "../start/parts";
import type { StartProblem } from "../start/types";
import type { OwnTeams, TeamsAnswer, TeamsServer } from "./types";

type Doing = "create" | "join";

/** The teams of the person, and the ways into another. `onTeams`: the app asks again which teams there are, for the choice at the top. */
export function TeamsPage({ server, onTeams }: { server: TeamsServer; onTeams: () => void }) {
  const t = useTranslations("teams"), tLoad = useTranslations("loadProblems"), levels = useTranslations("team.levels");
  const { teamId, selectTeam } = useApp();
  const { answer, retry, look, show } = useAnswer(() => server.list(), "teams");
  const [busy, setBusy] = useState<Doing | null>(null), [problem, setProblem] = useState<{ of: Doing; problem: StartProblem } | null>(null), [made, setMade] = useState<string | null>(null);
  useFresh(look);
  const data = answer?.ok ? answer.value : null;
  // A team may have answered while the page was open.
  const ids = data?.teams.map(({ id }) => id).join(" "), known = useRef(ids);
  useEffect(() => { if (known.current !== undefined && ids !== undefined && known.current !== ids) onTeams(); known.current = ids ?? known.current; }, [ids]);

  async function run<Value>(of: Doing, ask: () => Promise<TeamsAnswer<Value>>, done: (value: Value) => void) {
    if (busy) return false;
    setBusy(of);
    setProblem(null);
    setMade(null);
    const result = await ask();
    setBusy(null);
    if (result.ok) done(result.value); else setProblem({ of, problem: result.problem });
    return result.ok;
  }
  const all = (value: OwnTeams) => show({ ok: true, value });
  const newest = data?.teams.find(({ id }) => id === made);
  const failed = (of: Doing) => (problem?.of === of ? problem.problem : null);
  return (
    <div className="mx-auto grid max-w-2xl gap-8">
      <div><h1 className="text-title">{t("title")}</h1><p className="mt-1 text-body text-muted">{t("note")}</p></div>
      {!answer && <Loading>{t("loading")}</Loading>}
      {answer && !answer.ok && <Notice tone="danger" action={<Button onClick={retry}>{t("retry")}</Button>}>{tLoad(answer.problem === "alreadyAsked" ? "unknown" : answer.problem)}</Notice>}
      {data && (
        <>
          <section className="grid gap-3">
            <h2 className="text-heading">{t("mine")}</h2>
            {newest && <Notice tone="success" action={newest.id !== teamId && <Button onClick={() => selectTeam(newest.id)}>{t("workIn")}</Button>}>{t("made", { team: newest.name })}</Notice>}
            {data.teams.length === 0 ? <p className="text-control text-muted">{t("none")}</p> : (
              <ul aria-label={t("mine")} className="divide-y divide-line rounded-card border border-line bg-surface">
                {data.teams.map((team) => (
                  <li key={team.id} className="flex min-h-16 flex-wrap items-center gap-3 px-4 py-2.5">
                    <Avatar kind="team" name={team.name} />
                    <span className="min-w-0 flex-1 basis-40"><span className="block break-words text-control font-medium">{team.name}</span><span className="block break-words text-caption text-muted">{team.isOwner ? t("youOwn") : t("line", { owner: team.ownerEmail, level: levels(team.level) })}</span></span>
                    {team.id === teamId ? <Badge tone="selected">{t("here")}</Badge> : <Button aria-label={t("workInNamed", { team: team.name })} onClick={() => selectTeam(team.id)}>{t("workIn")}</Button>}
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="grid gap-3">
            <div><h2 className="text-heading">{t("join")}</h2><p className="text-control text-muted">{t("joinNote")}</p></div>
            <JoinTeams state={{ busy: busy !== null, problem: failed("join"), askToJoin: async (id) => { await run("join", () => server.askToJoin(id), all); } }} standing={data} onWithdraw={(id) => void run("join", () => server.withdraw(id), all)} />
          </section>
          <section className="grid gap-3">
            <h2 className="text-heading">{t("create")}</h2>
            {data.mayCreate ? <Create names={data.teams.map(({ name }) => name)} busy={busy === "create"} problem={failed("create")} onCreate={(name) => run("create", () => server.create(name), ({ teamId: id, all: value }) => { all(value); setMade(id); })} />
              : <p className="rounded-card border border-line bg-surface px-4 py-3 text-control">{t("whoCreates")}</p>}
          </section>
        </>
      )}
    </div>
  );
}

function Create({ names, busy, problem, onCreate }: { names: string[]; busy: boolean; problem: StartProblem | null; /** Whether it was created. */ onCreate: (name: string) => Promise<boolean> }) {
  const t = useTranslations("teams"), start = useTranslations("start");
  const [name, setName] = useState(""), id = useId();
  // The server takes the same name twice, and nothing tells the two apart afterwards.
  const same = !busy && names.find((one) => one.trim().toLowerCase() === name.trim().toLowerCase());
  return (
    <form className="grid gap-4 rounded-card border border-line bg-surface p-4" onSubmit={(event) => { event.preventDefault(); void onCreate(name.trim()).then((made) => { if (made) setName(""); }); }}>
      <p className="text-control text-muted">{t("createNote")}</p>
      <div className="grid gap-1.5"><label htmlFor={id} className="text-control font-semibold">{start("teamName")}</label><Input id={id} required maxLength={80} value={name} placeholder={start("teamNameExample")} onChange={(event) => setName(event.target.value)} /></div>
      <Problem state={{ problem }} />
      {same && <Notice tone="warning">{t("sameName", { team: same })}</Notice>}
      <Button type="submit" variant="primary" busy={busy} disabled={!name.trim()} className="justify-self-start">{start("createTeam")}</Button>
    </form>
  );
}
