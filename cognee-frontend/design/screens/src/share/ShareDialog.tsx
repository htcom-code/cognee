import { Button, ChoiceCards, Dialog, Loading, Notice, type Option } from "@cognee-ui/core";
import { Lock, Plus, UserRound, Users } from "lucide-react";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { Picker } from "../people/Picker";
import { teamLevels, usePickable } from "./parts";
import { RoleRow, SaveNotices, StagedFooter, StagedList, useStaged, useStagedClose } from "./staged";
import type { DatasetSharing, ShareChange, ShareServer, TeamLevel } from "./types";
import { useSharing } from "./useSharing";

type Scope = "owner" | "chosen" | "team";
const scopeOf = ({ team, grants, roles }: DatasetSharing): Scope => (team?.level ? "team" : roles.length > 0 || grants.some(({ isOwner }) => !isOwner) ? "chosen" : "owner");

/** First how far a dataset reaches, then the details of that. One save. */
export function ShareDialog({ server, dataset, onClose }: { server: ShareServer; dataset: { id: string; name: string }; onClose: () => void }) {
  const t = useTranslations("share");
  const tLoad = useTranslations("loadProblems");
  const { sharing, loadProblem, retry, save, saving, problem } = useSharing(server, dataset.id, onClose);
  const pickable = usePickable();
  const staged = useStaged(sharing);
  const [picked, setPicked] = useState<Scope | null>(null);
  const [picking, setPicking] = useState(false);
  const [saved, setSaved] = useState(false);

  const team = sharing?.team ?? null;
  const scope = picked ?? (sharing ? scopeOf(sharing) : "owner");
  const others = sharing?.grants.filter(({ isOwner }) => !isOwner) ?? [];
  const roles = sharing?.roles ?? [];
  const ending = [...others.map(({ principal }) => principal.name), ...roles.map(({ name, memberCount }) => t("roleNamed", { name, count: memberCount }))];
  const changes: ShareChange[] = !sharing ? [] : scope === "owner"
    ? [...(team?.level ? [{ to: "team" as const, level: null }] : []), ...others.map(({ principal }) => ({ to: "principal" as const, principalId: principal.id, level: null })), ...roles.map(({ id }) => ({ to: "role" as const, roleId: id, level: null }))]
    : staged.changes;
  const closing = useStagedClose(changes.length, onClose);

  function choose(next: Scope) {
    setPicked(next);
    setSaved(false);
    // The team starts with reading, or with what it had.
    staged.setTeam(next === "team" ? team?.level ?? "view" : null);
  }

  async function saveAll() {
    if (await save(changes)) { staged.reset(); setPicked(null); setPicking(false); setSaved(true); }
  }

  const levels = team ? teamLevels(team) : [];
  const options: Option<Scope>[] = [
    { value: "owner", label: t("scopes.owner"), note: t("scopeNotes.owner"), icon: <Lock aria-hidden className="size-4" /> },
    { value: "chosen", label: t("scopes.chosen"), note: t("scopeNotes.chosen"), icon: <UserRound aria-hidden className="size-4" /> },
  ];
  if (team && levels.length > 0) options.push({ value: "team", label: t("scopes.team", { team: team.name }), note: t("scopeNotes.team", { count: team.memberCount }), icon: <Users aria-hidden className="size-4" /> });

  return (
    <Dialog title={t("title", { name: dataset.name })} closeLabel={t("close")} onClose={closing.close}
      footer={sharing && <StagedFooter count={changes.length} saving={saving} onSave={() => void saveAll()} closing={closing} onDiscard={onClose} />}>
      {loadProblem && <Notice tone="danger" action={<Button onClick={retry}>{t("retry")}</Button>}>{tLoad(loadProblem)}</Notice>}
      {!sharing && !loadProblem && <Loading>{t("loading")}</Loading>}
      {sharing && (
        <div className="grid gap-5">
          <SaveNotices problem={problem} saved={saved && changes.length === 0} />
          <section className="grid gap-2">
            <h3 className="text-control text-muted">{t("scope")}</h3>
            <ChoiceCards aria-label={t("scope")} value={scope} options={options} onChange={choose} />
            {team && !team.mayShare && <p className="text-caption text-muted">{t("managersOnly")}</p>}
          </section>
          {scope === "owner" && ending.length > 0 && (
            <Notice tone="warning">{t("ownerOnlyEnds", { count: ending.length })} {ending.join(", ")}</Notice>
          )}
          {scope === "team" && team && (
            <section className="grid gap-2">
              <h3 className="text-control text-muted">{t("teamLevel")}</h3>
              <ChoiceCards<TeamLevel> aria-label={t("teamLevel")} value={staged.teamLevel ?? "view"} className="sm:grid-cols-2" onChange={staged.setTeam}
                options={levels.map((level) => ({ value: level, label: t(`levels.${level}`), note: t(`levelNotes.${level}`) }))} />
            </section>
          )}
          {scope !== "owner" && (
            <section className="grid gap-2">
              <h3 className="text-control text-muted">{scope === "team" ? t("besides") : t("result")}</h3>
              {scope === "team" && <p className="text-caption text-muted">{t("besidesNote")}</p>}
              <StagedList rows={staged.rows} set={staged.set} label={scope === "team" ? t("besides") : t("result")}>
                {roles.map((role) => <RoleRow key={role.id} role={role} ended={staged.endedRoles.has(role.id)} onEnd={(ended) => staged.endRole(role.id, ended)} />)}
              </StagedList>
              {picking
                ? <Picker people={sharing.candidates.map(pickable)} chosen={staged.added} onChange={staged.setAdded} emptyText={t("everybodyHasIt")} focusFirst />
                : <Button className="justify-start" onClick={() => setPicking(true)}><Plus aria-hidden className="size-4" />{t("addSomebody")}</Button>}
            </section>
          )}
        </div>
      )}
    </Dialog>
  );
}
