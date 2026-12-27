import { Avatar, Badge, Button, Notice } from "@cognee-ui/core";
import { Undo2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useTranslations } from "use-intl";
import { GrantRow, LevelSelect } from "./parts";
import type { DatasetLevel, DatasetSharing, Grant, RoleGrant, ShareChange, TeamLevel } from "./types";

export type Mark = "isNew" | "isChanged" | "isEnded" | null;
export interface StagedRow { grant: Grant; level: DatasetLevel | null; mark: Mark }

/** Changes that wait for one save. A change back to what it was is no change. */
export function useStaged(sharing: DatasetSharing | null) {
  const [team, setTeam] = useState<TeamLevel | null | undefined>(undefined);
  const [people, setPeople] = useState<ReadonlyMap<string, DatasetLevel | null>>(new Map());

  const [endedRoles, setEndedRoles] = useState<ReadonlySet<string>>(new Set());

  const teamLevel = team === undefined ? sharing?.team?.level ?? null : team;
  const had = new Map(sharing?.grants.map((grant) => [grant.principal.id, grant]));
  const rows: StagedRow[] = [
    ...(sharing?.grants ?? []).map((grant): StagedRow => {
      const next = people.get(grant.principal.id);
      return next === undefined ? { grant, level: grant.level, mark: null } : { grant, level: next, mark: next ? "isChanged" : "isEnded" };
    }),
    ...(sharing?.candidates ?? []).flatMap((principal): StagedRow[] => {
      const level = people.get(principal.id);
      return level ? [{ grant: { principal, level, isOwner: false, isYou: false, otherWays: [] }, level, mark: "isNew" }] : [];
    }),
  ];
  const changes: ShareChange[] = [
    ...(sharing?.team && teamLevel !== sharing.team.level ? [{ to: "team" as const, level: teamLevel }] : []),
    ...rows.filter(({ mark }) => mark).map(({ grant, level }) => ({ to: "principal" as const, principalId: grant.principal.id, level })),
    ...(sharing?.roles ?? []).filter(({ id }) => endedRoles.has(id)).map(({ id }) => ({ to: "role" as const, roleId: id, level: null })),
  ];

  function set(id: string, level: DatasetLevel | null | undefined) {
    const next = new Map(people);
    const before = had.get(id);
    if (level === undefined || (before ? before.level !== null && before.level === level : level === null)) next.delete(id);
    else next.set(id, level);
    setPeople(next);
  }

  return {
    teamLevel, setTeam, rows, changes, set, endedRoles,
    endRole(id: string, ended: boolean) {
      const next = new Set(endedRoles);
      if (ended) next.add(id); else next.delete(id);
      setEndedRoles(next);
    },
    added: new Set(rows.filter(({ mark }) => mark === "isNew").map(({ grant }) => grant.principal.id)),
    /** Those chosen now among the candidates: new ones may read, and those left out are dropped. */
    setAdded(chosen: Set<string>) {
      const next = new Map(people);
      for (const { id } of sharing?.candidates ?? []) if (!chosen.has(id)) next.delete(id); else if (!next.has(id)) next.set(id, "view");
      setPeople(next);
    },
    reset() { setTeam(undefined); setPeople(new Map()); setEndedRoles(new Set()); },
  };
}

const tones = { isNew: "success", isChanged: "warning", isEnded: "danger" } as const;

export function RoleRow({ role, ended, onEnd }: { role: RoleGrant; ended: boolean; onEnd: (ended: boolean) => void }) {
  const t = useTranslations("share");
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
      <Avatar kind="team" name={role.name} />
      <span className="min-w-0 flex-1">
        <span className="block break-words text-control font-medium">{role.name}</span>
        <span className="block text-caption text-muted">{t("roleNote", { count: role.memberCount })}</span>
      </span>
      {ended && <Badge tone={tones.isEnded}>{t("isEnded")}</Badge>}
      {ended ? <Button variant="ghost" aria-label={t("undoFor", { name: role.name })} onClick={() => onEnd(false)}><Undo2 aria-hidden className="size-4" />{t("undo")}</Button>
        : <LevelSelect quiet mayEnd custom name={role.name} value={role.level} levels={role.level ? [role.level] : []} onChange={(next) => { if (next === null) onEnd(true); }} />}
    </li>
  );
}

export function StagedList({ rows, set, label, children }: { rows: StagedRow[]; set: ReturnType<typeof useStaged>["set"]; label: string; children?: ReactNode }) {
  const t = useTranslations("share");
  return (
    <ul aria-label={label} className="divide-y divide-line">
      {rows.map(({ grant, level, mark }) => {
        const { id, name } = grant.principal;
        return (
          <GrantRow key={id} grant={{ ...grant, level }}>
            {mark && <Badge tone={tones[mark]}>{t(mark)}</Badge>}
            {grant.isOwner ? <span className="px-3 text-control text-muted">{t("owner")}</span>
              : mark === "isEnded" ? <Button variant="ghost" aria-label={t("undoFor", { name })} onClick={() => set(id, undefined)}><Undo2 aria-hidden className="size-4" />{t("undo")}</Button>
              : <LevelSelect quiet mayEnd custom name={name} value={level} onChange={(next) => set(id, next)} />}
          </GrantRow>
        );
      })}
      {children}
    </ul>
  );
}

/** The one save of all changes. Closing with changes asks first. */
export function useStagedClose(count: number, onClose: () => void) {
  const [asking, setAsking] = useState(false);
  return { asking: asking && count > 0, close: () => (count > 0 ? setAsking(true) : onClose()), keep: () => setAsking(false) };
}

/** Takes the place of the buttons while it asks. */
export function DiscardQuestion({ onKeep, onDiscard }: { onKeep: () => void; onDiscard: () => void }) {
  const t = useTranslations("share");
  return (
    <>
      <span role="alert" className="flex-1 basis-48 text-control">{t("unsaved")}</span>
      <Button onClick={onKeep}>{t("keepEditing")}</Button>
      <Button variant="danger" onClick={onDiscard}>{t("discard")}</Button>
    </>
  );
}

export function StagedFooter({ count, saving, onSave, closing, onDiscard }: { count: number; saving: boolean; onSave: () => void; closing: ReturnType<typeof useStagedClose>; onDiscard: () => void }) {
  const t = useTranslations("share");
  if (closing.asking) return <DiscardQuestion onKeep={closing.keep} onDiscard={onDiscard} />;
  return (
    <>
      <span role="status" className="flex-1 text-control text-muted">{t("changeCount", { count })}</span>
      <Button onClick={closing.close}>{t(count === 0 ? "close" : "cancel")}</Button>
      <Button variant="primary" busy={saving} disabled={count === 0} onClick={onSave}>{t("saveChanges")}</Button>
    </>
  );
}

export function SaveNotices({ problem, saved }: { problem: "notAllowed" | "gone" | "offline" | "unknown" | null; saved: boolean }) {
  const t = useTranslations("share");
  if (problem) return <Notice tone="danger">{t(`problems.${problem}`)}</Notice>;
  return saved ? <Notice tone="success">{t("changed")}</Notice> : null;
}
