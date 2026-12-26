import { Avatar, Badge, Select, type Option } from "@cognee-ui/core";
import type { ReactNode } from "react";
import { useTranslations } from "use-intl";
import type { Pickable } from "../people/Picker";
import type { DatasetLevel, Grant, OtherWay, Principal, TeamLevel } from "./types";

type Choice = DatasetLevel | "none";

export function LevelSelect({ name, value, levels = ["view", "edit", "editAndDelete"], mayEnd, custom, disabled, quiet, onChange }: {
  name: string;
  value: DatasetLevel | null;
  levels?: readonly DatasetLevel[];
  /** Offers to end it, which is the level null. */
  mayEnd?: boolean;
  /** Null is then a set of permissions that is none of the levels, not the lack of any. */
  custom?: boolean;
  disabled?: boolean;
  quiet?: boolean;
  onChange: (level: DatasetLevel | null) => void;
}) {
  const t = useTranslations("share");
  const options: Option<Choice>[] = levels.map((level) => ({ value: level, label: t(`levels.${level}`), note: t(`levelNotes.${level}`) }));
  if (mayEnd) options.push({ value: "none", label: t("levels.none") });
  return (
    <Select aria-label={t("levelOf", { name })} options={options} otherwise={t("otherLevel")} value={value ?? (custom ? ("other" as Choice) : "none")} disabled={disabled} quiet={quiet}
      onChange={(choice) => onChange(choice === "none" ? null : choice)} />
  );
}

export function PrincipalText({ principal, you, otherWays = [], level }: { principal: Principal; you?: boolean; otherWays?: OtherWay[]; level?: DatasetLevel | null }) {
  const t = useTranslations("share");
  return (
    <>
      <Avatar kind={principal.kind} name={principal.name} />
      <span className="min-w-0 flex-1">
        <span className="block break-words text-control font-medium">{principal.name}{you && <> <Badge>{t("you")}</Badge></>}</span>
        <span className="block text-caption text-muted">
          {[t(`kinds.${principal.kind}`), principal.createdBy && t("madeBy", { email: principal.createdBy }), ...otherWays.map((way) => t(`ways.${way}`))].filter(Boolean).join(" · ")}
        </span>
        {principal.readsOnly && level && level !== "view" && <span className="block text-caption text-warning">{t("readsOnly")}</span>}
      </span>
    </>
  );
}

export function GrantRow({ grant, children }: { grant: Grant; children: ReactNode }) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
      <PrincipalText principal={grant.principal} you={grant.isYou} otherWays={grant.isOwner ? [] : grant.otherWays} level={grant.level} />
      {children}
    </li>
  );
}

/** What a team that may not share with everyone can still choose: what it has, and less. */
export function teamLevels(team: { level: TeamLevel | null; mayShare: boolean }): TeamLevel[] {
  if (team.mayShare || team.level === "edit") return ["view", "edit"];
  return team.level === "view" ? ["view"] : [];
}

/** The people, agents and system accounts of a dataset, for a picker. */
export function usePickable(): (principal: Principal) => Pickable {
  const t = useTranslations("share");
  return ({ id, kind, name, createdBy }) => ({ id, kind, name, note: [t(`kinds.${kind}`), createdBy && t("madeBy", { email: createdBy })].filter(Boolean).join(" · ") });
}
