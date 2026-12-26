import { Avatar, Badge, Button, Checkbox, Input, Notice, Textarea } from "@cognee-ui/core";
import { useId, useState, type FormEvent } from "react";
import { useFormatter, useLocale, useNow, useTranslations } from "use-intl";
import { useAnswer } from "../shell/context";
import type { OwnRequest, RequestAnswer, RequestProblem, RequestsServer, TeamAccess, Wanted } from "./types";

/** The own access and requests, and what changes them. The state after each change comes from the server. */
export function useOwnAccess(server: RequestsServer, teamId: string) {
  const { answer, retry, refresh } = useAnswer(() => server.mine(teamId), teamId);
  const [latest, setLatest] = useState<{ teamId: string; access: TeamAccess } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<RequestProblem | null>(null);
  async function run(ask: () => Promise<RequestAnswer<TeamAccess>>) {
    if (busy) return false;
    setBusy(true);
    setProblem(null);
    const result = await ask();
    setBusy(false);
    if (result.ok) setLatest({ teamId, access: result.value });
    else {
      setProblem(result.problem);
      // It was decided in the meantime, so the answer is there now.
      if (result.problem === "decided") { setLatest(null); refresh(); }
    }
    return result.ok;
  }
  return {
    access: latest?.teamId === teamId ? latest.access : (answer?.ok ? answer.value : null), failed: answer && !answer.ok ? answer.problem : null, retry, busy, problem, forget: () => setProblem(null),
    ask: (wanted: Wanted, message: string) => run(() => server.ask(teamId, { wanted, message: message.trim() || null })),
    withdraw: (id: string) => run(() => server.withdraw(teamId, id)),
    close: (id: string) => run(() => server.close(teamId, id)),
  };
}
export type OwnAccess = ReturnType<typeof useOwnAccess>;

export function useAskNames(people: TeamAccess["askWhom"]) {
  return new Intl.ListFormat(useLocale(), { type: "disjunction" }).format(people.map(({ name, email }) => (name ?? email).replaceAll(" ", "\u00a0")));
}

export function Deciders({ people }: { people: TeamAccess["askWhom"] }) {
  const t = useTranslations("requests");
  return (
    <ul aria-label={t("decide")} className="flex flex-wrap gap-x-6 gap-y-3">
      {people.map(({ name, email, isOwner }) => (
        <li key={email} className="flex min-w-0 items-center gap-3">
          <Avatar kind="person" name={name ?? email} />
          <span className="min-w-0"><span className="block break-words text-control font-medium">{name ?? email} <Badge>{t(isOwner ? "owner" : "admin")}</Badge></span>{name && <span className="block break-words text-caption text-muted">{email}</span>}</span>
        </li>
      ))}
    </ul>
  );
}

/** What is needed besides the choice itself. The form keeps what was written when sending fails. */
export function AskForm({ id, kind, onSend }: { id: string; kind: Wanted["kind"]; onSend: (wanted: Wanted, message: string) => void }) {
  const t = useTranslations("requests");
  const own = useId();
  const [about, setAbout] = useState("");
  const [message, setMessage] = useState("");
  const [edits, setEdits] = useState(false);
  const [missing, setMissing] = useState(false);
  function submit(event: FormEvent) {
    event.preventDefault();
    if (kind === "dataset" && !about.trim()) return setMissing(true);
    onSend(kind === "dataset" ? { kind, about: about.trim(), level: edits ? "edit" : "view" } : { kind, level: "write" }, message);
  }
  return (
    <form id={id} noValidate onSubmit={submit} className="grid gap-4">
      {kind === "dataset" && (
        <div className="grid gap-1.5">
          <label htmlFor={`${own}a`} className="text-control font-semibold">{t("about")}</label>
          <Input id={`${own}a`} autoComplete="off" placeholder={t("aboutExample")} value={about} aria-invalid={missing} aria-describedby={missing ? `${own}p` : undefined} onChange={(event) => { setAbout(event.target.value); setMissing(false); }} />
          <label className="flex min-h-11 cursor-pointer items-center gap-3 text-control"><Checkbox aria-label={t("edits")} checked={edits} onCheckedChange={(on) => setEdits(on === true)} />{t("edits")}</label>
          {missing && <p id={`${own}p`} role="alert" className="text-control text-danger">{t("aboutMissing")}</p>}
        </div>
      )}
      <div className="grid gap-1.5">
        <label htmlFor={`${own}m`} className="text-control font-semibold">{t("message")}</label>
        <Textarea id={`${own}m`} rows={2} placeholder={t("messageExample")} value={message} onChange={(event) => setMessage(event.target.value)} />
      </div>
    </form>
  );
}

function useWanted() {
  const t = useTranslations("requests");
  const level = useTranslations("team.levels");
  return (wanted: Wanted) => wanted.kind === "level" ? t("wantedLevel", { level: level(wanted.level) }) : t("wantedDataset", { about: wanted.about });
}

/** What became of a request, with the answer in full. */
export function OwnRequestLine({ request, own }: { request: OwnRequest; own: OwnAccess }) {
  const t = useTranslations("requests");
  const teamLevel = useTranslations("team.levels"), datasetLevel = useTranslations("datasets.levels");
  const format = useFormatter(), now = useNow();
  const what = useWanted()(request.wanted);
  const { state, given, reason } = request;
  const waits = state === "waiting";
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <div className="min-w-0 flex-1 basis-60">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-control font-medium"><span className="min-w-0 break-words">{what}</span><Badge tone={{ waiting: "warning", accepted: "success", rejected: "danger" }[state] as "warning" | "success" | "danger"}>{t(`states.${state}`)}</Badge></p>
        <p className="text-caption text-muted">{waits ? t("askedAt", { time: format.relativeTime(new Date(request.askedAt), now) }) : t("decidedAt", { time: format.relativeTime(new Date(request.decidedAt ?? request.askedAt), now) })}</p>
        {given && <p className="mt-1 text-control">{given.kind === "level" ? t("gotLevel", { level: teamLevel(given.level) }) : t("gotDataset", { name: given.dataset.name, level: datasetLevel(given.level) })}</p>}
        {reason && <p className="mt-1 break-words text-control">{t("answer", { reason })}</p>}
      </div>
      <Button variant="ghost" aria-label={t(waits ? "withdrawNamed" : "putAwayNamed", { what })} busy={own.busy} onClick={() => void (waits ? own.withdraw : own.close)(request.id)}>{t(waits ? "withdraw" : "putAway")}</Button>
    </div>
  );
}

export function AccessFailed({ own }: { own: OwnAccess }) {
  const t = useTranslations("requests");
  if (own.failed) return <Notice tone="danger" action={<Button onClick={own.retry}>{t("retry")}</Button>}>{t(`problems.${own.failed}`)}</Notice>;
  return null;
}
