import { Checkbox, ChoiceCards, Select } from "@cognee-ui/core";
import { useTranslations } from "use-intl";
import { LevelSelect } from "../share/parts";
import type { DatasetLevel } from "../share/types";
import type { Pickable } from "../people/Picker";
import type { Account, AddMembersData, MemberLevel } from "./types";

export const nameOf = ({ name, email }: Account): string => name ?? email;
export const accountToPick = (account: Account): Pickable => ({ id: account.id, kind: "person", name: nameOf(account), note: account.name ? account.email : "" });

function useLevels(mayMakeAdmins: boolean) {
  const t = useTranslations("team");
  return (["read", "write", ...(mayMakeAdmins ? ["admin" as const] : [])] as MemberLevel[]).map((value) => ({ value, label: t(`levels.${value}`), note: t(`levelNotes.${value}`) }));
}

/** One level for all of them. */
export function MemberLevelCards({ value, mayMakeAdmins, onChange }: { value: MemberLevel; mayMakeAdmins: boolean; onChange: (level: MemberLevel) => void }) {
  const t = useTranslations("members");
  return <ChoiceCards aria-label={t("level")} value={value} options={useLevels(mayMakeAdmins)} onChange={onChange} />;
}

export function MemberLevelSelect({ name, value, mayMakeAdmins, onChange }: { name: string; value: MemberLevel; mayMakeAdmins: boolean; onChange: (level: MemberLevel) => void }) {
  const t = useTranslations("members");
  return <Select aria-label={t("levelFor", { name })} value={value} options={useLevels(mayMakeAdmins)} onChange={onChange} />;
}

/** The datasets somebody can get right away, each with its own level. Those of the whole team are there without a choice. */
export function DatasetChoice({ datasets, chosen, onChange }: { datasets: AddMembersData["datasets"]; chosen: ReadonlyMap<string, DatasetLevel>; onChange: (chosen: Map<string, DatasetLevel>) => void }) {
  const t = useTranslations("members");
  if (datasets.length === 0) return <p className="text-control text-muted">{t("noDatasets")}</p>;
  const set = (id: string, level: DatasetLevel | null) => {
    const next = new Map(chosen);
    if (level) next.set(id, level); else next.delete(id);
    onChange(next);
  };
  return (
    <ul aria-label={t("datasets")} className="rounded-card border border-line p-1">
      {datasets.map(({ id, name, ownerEmail, teamLevel }) => {
        const level = chosen.get(id);
        return (
          <li key={id} className="flex flex-wrap items-center gap-x-2 rounded-control px-2">
            <label className="flex min-h-12 min-w-0 flex-1 basis-48 cursor-pointer items-center gap-3 py-1.5">
              <Checkbox checked={teamLevel !== null || level !== undefined} disabled={teamLevel !== null} aria-label={name} onCheckedChange={(checked) => set(id, checked === true ? "view" : null)} />
              <span className="min-w-0">
                <span className="block break-words text-control font-medium">{name}</span>
                <span className="block break-words text-caption text-muted">{teamLevel ? t("throughTeam") : t("ownerIs", { email: ownerEmail })}</span>
              </span>
            </label>
            {level && <LevelSelect quiet name={name} value={level} onChange={(next) => next && set(id, next)} />}
          </li>
        );
      })}
    </ul>
  );
}
