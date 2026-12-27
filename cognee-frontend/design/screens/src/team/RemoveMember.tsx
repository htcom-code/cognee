import { Button, Loading, Notice, Select } from "@cognee-ui/core";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { useAnswer } from "../shell/context";
import type { Member, TeamProblem, TeamServer } from "./types";

const MANY = 8;
/** Asks before somebody leaves. Whoever has datasets here can only go once somebody else takes care of them. */
export function RemoveMember({ server, teamId, member, members, onClose, onDone }: { server: TeamServer; teamId: string; member: Member; members: Member[]; onClose: () => void; onDone: (problem: TeamProblem | null) => void }) {
  const t = useTranslations("team"), tLoad = useTranslations("loadProblems"), name = member.name ?? member.email;
  const { answer, retry } = useAnswer(() => server.owned(teamId, member.id), `owned ${member.id}`);
  const able = members.filter((one) => one.id !== member.id && !one.isSystem), [chosen, setChosen] = useState(() => (able.find(({ isYou }) => isYou) ?? able.find(({ isOwner }) => isOwner) ?? able[0])?.id ?? null);
  const [busy, setBusy] = useState(false), [more, setMore] = useState(false), owned = answer?.ok ? answer.value : [];
  async function remove() {
    setBusy(true);
    const said = await server.remove(teamId, member.id, owned.length > 0 ? chosen : null);
    if (said.ok) return onDone(null);
    setBusy(false);
    // Another one was made in the meantime: it is asked again who takes care of all of them.
    if (said.problem === "ownsDatasets") { setMore(true); retry(); } else onDone(said.problem);
  }
  return (
    <div role="group" aria-label={t("removeNamed", { name })} className="grid basis-full gap-3 rounded-card bg-sunken p-3 text-control">
      <p>{t("removeQuestion", { name })}</p>
      {!answer ? <Loading>{t("loading")}</Loading> : !answer.ok ? <Notice tone="danger" action={<Button onClick={retry}>{t("retry")}</Button>}>{answer.problem === "ownsDatasets" ? t("problems.unknown") : tLoad(answer.problem)}</Notice> : owned.length > 0 && (
        <>
          {more && <Notice tone="warning">{t("ownsMore")}</Notice>}
          <div className="grid gap-1"><p className="font-semibold">{t("owns", { name, count: owned.length })}</p>
            <ul className="grid list-disc gap-1 pl-5">{owned.slice(0, MANY).map((one) => <li key={one.id} className="break-words">{one.name}</li>)}</ul>{owned.length > MANY && <p className="text-muted">{t("ownsOthers", { count: owned.length - MANY })}</p>}</div>
          {able.length > 0 && <div className="grid justify-items-start gap-1"><p className="font-semibold">{t("takesOver")}</p>
            <Select aria-label={t("takesOver")} className="min-w-0 max-w-full" value={chosen ?? "-"} disabled={busy} onChange={setChosen} options={able.map((one) => ({ value: one.id, label: `${one.name ?? one.email}${one.isYou ? ` (${t("you")})` : ""}`, note: one.name ? one.email : undefined }))} />
            <p className="text-caption text-muted">{t("takesOverNote", { name })}</p></div>}
        </>
      )}
      <div className="flex flex-wrap justify-end gap-2"><Button disabled={busy} onClick={onClose}>{t("keep")}</Button><Button variant="danger" busy={busy} disabled={!answer?.ok || (owned.length > 0 && chosen === null)} onClick={() => void remove()}>{t("remove")}</Button></div>
    </div>
  );
}
