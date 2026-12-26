import { Avatar, Button, Dialog, Loading, Notice } from "@cognee-ui/core";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { Picker } from "../people/Picker";
import { DiscardQuestion, useStagedClose } from "../share/staged";
import type { DatasetLevel } from "../share/types";
import { useAnswer, useApp } from "../shell/context";
import { accountToPick, DatasetChoice, MemberLevelSelect, nameOf } from "./parts";
import type { AddMembersProblem, AddMembersServer, MemberLevel } from "./types";

/** What was chosen is no longer true, so the lists are asked for again. */
const OUTDATED: AddMembersProblem[] = ["accountGone", "alreadyMember", "datasetGone"];

/** Those that are still in the list. */
const among = <Value,>(chosen: ReadonlyMap<string, Value>, list: { id: string }[] = []) => new Map([...chosen].filter(([id]) => list.some((one) => one.id === id)));

/** People, a level for each of them, and the datasets they get, all in one save. */
export function AddMembersDialog({ server, team, onClose }: { server: AddMembersServer; team: { id: string; name: string }; onClose: () => void }) {
  const t = useTranslations("members");
  const tLoad = useTranslations("loadProblems");
  const { teamId } = useApp();
  const { answer, retry, refresh } = useAnswer(() => server.load(team.id), team.id);
  const [people, setPeople] = useState<ReadonlyMap<string, MemberLevel>>(new Map());
  const [datasets, setDatasets] = useState<ReadonlyMap<string, DatasetLevel>>(new Map());
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<AddMembersProblem | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const data = answer?.ok ? answer.data : null;
  const chosen = among(people, data?.accounts);
  const shares = among(datasets, data?.datasets);
  const closing = useStagedClose(done ? 0 : chosen.size + shares.size, onClose);

  async function add() {
    setBusy(true);
    setProblem(null);
    const result = await server.add(team.id, {
      members: [...chosen].map(([accountId, level]) => ({ accountId, level })),
      shares: [...shares].map(([datasetId, level]) => ({ datasetId, level })),
    });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem);
      if (OUTDATED.includes(result.problem)) refresh();
      return;
    }
    setDone([t("added", { count: result.added.length }), shares.size > 0 && t("sharedDone", { count: shares.size })].filter(Boolean).join(" "));
  }

  const label = shares.size > 0 && chosen.size > 0 ? t("addAndShare", { people: chosen.size, datasets: shares.size }) : t("addCount", { count: chosen.size });
  const footer = done ? <Button variant="primary" onClick={onClose}>{t("done")}</Button>
    : closing.asking ? <DiscardQuestion onKeep={closing.keep} onDiscard={onClose} />
    : data && data.accounts.length > 0 ? <><Button onClick={closing.close}>{t("cancel")}</Button><Button variant="primary" busy={busy} disabled={chosen.size === 0} onClick={() => void add()}>{label}</Button></>
    : undefined;
  return (
    <Dialog wide={!done} title={t("title", { team: team.name })} closeLabel={t("close")} onClose={closing.close} footer={footer}>
      {!answer && <Loading>{t("loading")}</Loading>}
      {answer && !answer.ok && <Notice tone="danger" action={<Button onClick={retry}>{t("retry")}</Button>}>{tLoad(answer.problem)}</Notice>}
      {problem && <div className="mb-3"><Notice tone="danger">{t(`problems.${problem}`)}{OUTDATED.includes(problem) && ` ${t("listsAreNew")}`}</Notice></div>}
      {done && <Notice tone="success">{done}</Notice>}
      {data && !done && (
        <div className="grid items-start gap-6 md:grid-cols-2">
          <section className="grid min-w-0 gap-2">
            <h3 className="text-control text-muted">{t("choose")}</h3>
            <Picker people={data.accounts.map(accountToPick)} chosen={new Set(chosen.keys())} emptyText={t("nobody")}
              onChange={(next) => setPeople(new Map([...next].map((id) => [id, chosen.get(id) ?? "read"])))} />
          </section>
          {data.accounts.length > 0 && (
            <div className="grid min-w-0 gap-5">
              <section className="grid gap-2">
                <h3 className="text-control text-muted">{t("level")}</h3>
                {chosen.size === 0 ? <p className="text-control">{t("chosen", { count: 0 })}</p> : (
                  <ul aria-label={t("level")} className="divide-y divide-line">
                    {data.accounts.filter(({ id }) => chosen.has(id)).map((account) => (
                      <li key={account.id} className="flex items-center gap-3 py-1.5">
                        <Avatar kind="person" name={nameOf(account)} />
                        <span className="min-w-0 flex-1 break-words text-control font-medium">{nameOf(account)}</span>
                        <MemberLevelSelect name={nameOf(account)} value={chosen.get(account.id)!} mayMakeAdmins={data.mayMakeAdmins} onChange={(level) => setPeople(new Map(chosen).set(account.id, level))} />
                      </li>
                    ))}
                  </ul>
                )}
              </section>
              <section className="grid gap-2">
                <h3 className="text-control text-muted">{t("datasets")}</h3>
                {teamId === team.id || data.datasets.length > 0 ? (
                  <>
                    <p className="text-caption text-muted">{t("datasetsNote")}</p>
                    <DatasetChoice datasets={data.datasets} chosen={shares} onChange={setDatasets} />
                  </>
                ) : <p className="text-control text-muted">{t("datasetsElsewhere", { team: team.name })}</p>}
                {[...chosen.values()].includes("read") && [...shares.values()].some((one) => one !== "view") && <Notice tone="warning">{t("readersOnlyView")}</Notice>}
              </section>
            </div>
          )}
        </div>
      )}
    </Dialog>
  );
}
