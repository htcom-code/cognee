import { Avatar, Button, Checkbox, Loading, Notice, Select, Textarea } from "@cognee-ui/core";
import { useId, useState } from "react";
import { useTranslations } from "use-intl";
import { MemberLevelSelect } from "../members/parts";
import type { MemberLevel } from "../members/types";
import type { DatasetLevel } from "../share/types";
import { useAnswer } from "../shell/context";
import { useAgo } from "../shell/time";
import type { Given, RequestAnswer, RequestProblem, RequestsServer, TeamRequest, TeamRequests } from "./types";

const LEVELS: DatasetLevel[] = ["view", "edit"];

/** What people ask the team for, all in one list. */
export function RequestList({ server, teamId, onDecided }: { server: RequestsServer; teamId: string; /** One less waits. */ onDecided?: () => void }) {
  const t = useTranslations("requests");
  const { answer, retry } = useAnswer(() => server.open(teamId), teamId);
  const [latest, setLatest] = useState<{ teamId: string; value: TeamRequests } | null>(null);
  const [open, setOpen] = useState<{ id: string; what: "accept" | "reject" } | null>(null);
  const [busy, setBusy] = useState(false);
  const [told, setTold] = useState<RequestProblem | "accepted" | "rejected" | null>(null);
  if (answer && !answer.ok) return <Notice tone="danger" action={<Button onClick={retry}>{t("retry")}</Button>}>{t(`problems.${answer.problem}`)}</Notice>;
  if (!answer) return <Loading>{t("loading")}</Loading>;
  const { requests, datasets } = latest?.teamId === teamId ? latest.value : answer.value;

  async function decide(what: "accepted" | "rejected", ask: () => Promise<RequestAnswer<TeamRequests>>) {
    if (busy) return;
    setBusy(true);
    setTold(null);
    const result = await ask();
    setBusy(false);
    setTold(result.ok ? what : result.problem);
    if (result.ok) { setLatest({ teamId, value: result.value }); setOpen(null); onDecided?.(); }
  }
  return (
    <div className="grid gap-3">
      <Joining key={teamId} server={server} teamId={teamId} initial={answer.value.openToJoin} />
      {told && <Notice tone={told === "accepted" || told === "rejected" ? "success" : "danger"}>{told === "accepted" || told === "rejected" ? t(told) : t(`problems.${told}`)}</Notice>}
      {requests.length === 0 ? <p className="rounded-card border border-line bg-surface px-4 py-10 text-center text-control text-muted">{t("none")}</p> : (
        <ul aria-label={t("open")} className="divide-y divide-line rounded-card border border-line bg-surface">
          {requests.map((request) => (
            <li key={request.id} className="grid gap-4 p-4">
              <Head request={request} open={open?.id === request.id} choose={(what) => { setTold(null); setOpen({ id: request.id, what }); }} />
              {open?.id === request.id && (open.what === "accept"
                ? <Accept request={request} datasets={datasets} busy={busy} onClose={() => setOpen(null)} onDo={(given, reason) => void decide("accepted", () => server.accept(teamId, request.id, given, reason))} />
                : <Reject request={request} busy={busy} onClose={() => setOpen(null)} onDo={(reason) => void decide("rejected", () => server.reject(teamId, request.id, reason))} />)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Whether people outside the team can ask to join it. */
function Joining({ server, teamId, initial }: { server: RequestsServer; teamId: string; initial: boolean }) {
  const t = useTranslations("requests.joining");
  const noteId = useId();
  const [isOpen, setIsOpen] = useState(initial), [wanted, setWanted] = useState<boolean | null>(null);
  const [told, setTold] = useState<"on" | "off" | "notAllowed" | "offline" | "unknown" | null>(null);
  async function change(next: boolean) {
    if (wanted !== null) return;
    setWanted(next); setTold(null);
    const result = await server.setOpenToJoin(teamId, next);
    setWanted(null);
    if (result.ok) { setIsOpen(result.value); setTold(result.value ? "on" : "off"); }
    else setTold(result.problem === "notAllowed" || result.problem === "offline" ? result.problem : "unknown");
  }
  const failed = told !== null && told !== "on" && told !== "off";
  return (
    <div className="grid gap-3 rounded-card border border-line bg-surface p-4">
      <label className="flex min-h-11 cursor-pointer items-start gap-3">
        <Checkbox className="mt-0.5" checked={wanted ?? isOpen} aria-label={t("label")} aria-describedby={noteId} aria-busy={wanted !== null} onCheckedChange={(is) => void change(is === true)} />
        <span><span className="block text-control font-medium">{t("label")}</span><span id={noteId} className="block max-w-prose text-caption text-muted">{t(isOpen ? "onNote" : "offNote")}</span></span>
      </label>
      <p role="status" className="text-caption text-muted empty:hidden">{wanted !== null ? t("saving") : told && !failed ? t(told) : null}</p>
      {failed && <Notice tone="danger">{t(`problems.${told}`)}</Notice>}
    </div>
  );
}

const called = ({ person }: TeamRequest) => person.name ?? person.email;

function Head({ request, open, choose }: { request: TeamRequest; open: boolean; choose: (what: "accept" | "reject") => void }) {
  const t = useTranslations("requests");
  const level = useTranslations("team.levels");
  const ago = useAgo();
  const { person, wanted, message } = request;
  return (
    <div className="flex flex-wrap items-start gap-x-3 gap-y-3">
      <Avatar kind="person" name={called(request)} />
      <div className="min-w-0 flex-1 basis-60">
        <p className="break-words text-control font-semibold">{called(request)}</p>
        <p className="break-words text-caption text-muted">{person.name && `${person.email} · `}{request.level ? t("now", { level: level(request.level) }) : t("outside")} · {ago(request.askedAt)}</p>
        <p className="mt-2 break-words text-body font-medium">{wanted.kind === "join" ? t("wantsJoin") : wanted.kind === "level" ? t("wantsLevel", { level: level(wanted.level) }) : t("wantsDataset", { about: wanted.about })}</p>
        {message && <p className="mt-1 max-w-prose break-words border-l-2 border-line-strong pl-3 text-control text-muted">{message}</p>}
      </div>
      {!open && <span className="flex gap-2 max-sm:pl-12"><Button aria-label={t("rejectNamed", { name: called(request) })} onClick={() => choose("reject")}>{t("reject")}</Button><Button variant="primary" aria-label={t("acceptNamed", { name: called(request) })} onClick={() => choose("accept")}>{t("accept")}</Button></span>}
    </div>
  );
}

function Accept({ request, datasets, busy, onClose, onDo }: { request: TeamRequest; datasets: TeamRequests["datasets"]; busy: boolean; onClose: () => void; onDo: (given: Given, reason: string | null) => void }) {
  const t = useTranslations("requests");
  const tLevel = useTranslations("datasets.levels");
  const { wanted } = request;
  const name = called(request);
  const teamLevel = useTranslations("team.levels");
  const [reason, setReason] = useState("");
  const reasonId = useId();
  // Somebody new starts with the lowest access. Between what a reader has and what they ask for there is nothing to choose.
  const [level, setLevel] = useState<MemberLevel>(wanted.kind === "level" ? wanted.level : "read");
  const [datasetId, setDatasetId] = useState("");
  const [as, setAs] = useState<DatasetLevel>("view");
  const dataset = datasets.find(({ id }) => id === datasetId);
  const given: Given | null = wanted.kind !== "dataset" ? { kind: "level", level } : dataset ? { kind: "dataset", dataset, level: as } : null;
  const less = wanted.kind === "dataset" && LEVELS.indexOf(as) < LEVELS.indexOf(wanted.level);
  return (
    <div role="group" aria-label={t("acceptNamed", { name })} className="grid gap-3 rounded-card border border-line bg-background p-4 text-control">
      {wanted.kind === "level" ? <p className="font-semibold">{t("getsLevel", { name, level: teamLevel(wanted.level) })}</p> : wanted.kind === "join" ? (
        <><p className="font-semibold">{t("giveLevel", { name })}</p><span><MemberLevelSelect name={name} value={level} mayMakeAdmins={false} onChange={setLevel} /></span></>
      ) : datasets.length === 0 ? <p>{t("noDatasets")}</p> : (
        <div className="flex flex-wrap gap-4">
          <div className="grid min-w-0 gap-1.5"><span className="font-semibold">{t("giveDataset")}</span><Select aria-label={t("giveDataset")} value={datasetId} otherwise={t("chooseDataset")} onChange={setDatasetId} options={datasets.map((one) => ({ value: one.id, label: one.name }))} /></div>
          <div className="grid gap-1.5"><span className="font-semibold">{t("giveAs")}</span><Select<DatasetLevel> aria-label={t("giveAs")} value={as} onChange={setAs} options={LEVELS.map((value) => ({ value, label: tLevel(value) }))} /></div>
        </div>
      )}
      {wanted.kind === "join" && <p className="text-muted">{t("opensNothing")}</p>}
      {wanted.kind === "dataset" && request.level === "read" && as !== "view" ? <p>{t("stillReads", { name, level: tLevel("view") })}</p> : less && <p>{t("lessThanAsked", { name })}</p>}
      {less && (
        <div className="grid gap-1.5">
          <label htmlFor={reasonId} className="font-semibold">{t("reason", { name })}</label>
          <Textarea id={reasonId} rows={2} value={reason} onChange={(event) => setReason(event.target.value)} />
        </div>
      )}
      <div className="flex flex-wrap justify-end gap-2"><Button onClick={onClose}>{t("cancel")}</Button><Button variant="primary" busy={busy} disabled={!given} onClick={() => { if (given) onDo(given, less && reason.trim() ? reason.trim() : null); }}>{t("acceptAs")}</Button></div>
    </div>
  );
}

function Reject({ request, busy, onClose, onDo }: { request: TeamRequest; busy: boolean; onClose: () => void; onDo: (reason: string | null) => void }) {
  const t = useTranslations("requests");
  const [reason, setReason] = useState("");
  const id = useId();
  const name = called(request);
  return (
    <div role="group" aria-label={t("rejectNamed", { name })} className="grid gap-3 rounded-card border border-line bg-background p-4">
      <label htmlFor={id} className="text-control font-semibold">{t("reason", { name })}</label>
      <Textarea id={id} rows={2} value={reason} onChange={(event) => setReason(event.target.value)} />
      <div className="flex flex-wrap justify-end gap-2"><Button onClick={onClose}>{t("cancel")}</Button><Button variant="danger" busy={busy} onClick={() => onDo(reason.trim() || null)}>{t("rejectDo")}</Button></div>
    </div>
  );
}
