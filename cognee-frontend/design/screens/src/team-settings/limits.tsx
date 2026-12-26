import { Button, ChoiceCards, Dialog, Notice, Select } from "@cognee-ui/core";
import { useState } from "react";
import { useTranslations } from "use-intl";
import type { Member } from "../team/types";
import type { TeamTools, ToolLimit } from "./types";

const ORDER: ToolLimit[] = ["off", "read", "write", "admin"];
const USUAL = "usual";

export interface MemberToolsProps { member: Member; tools: TeamTools; busy: boolean; /** Null for what is usual in the team. */ onChange: (limit: ToolLimit | null) => void }

/** What can be set for this member. Only who manages the team can have tools that manage it. */
export function useLimits({ member, tools }: Pick<MemberToolsProps, "member" | "tools">) {
  const t = useTranslations("teamSettings"), limit = useTranslations("teamSettings.limits"), note = useTranslations("teamSettings.limitNotes");
  const manages = member.isOwner || member.level === "admin";
  return [
    { value: USUAL, label: t("asUsual", { limit: limit(tools.usual) }), note: t("asUsualNote") },
    ...ORDER.filter((one) => one !== "admin" || manages).map((one) => ({ value: one as string, label: limit(one), note: note(one) })),
  ];
}
const toLimit = (value: string) => (value === USUAL ? null : (value as ToolLimit));

/** Opens a window for one member. The row itself only says what is different from the rest. */
export function MemberToolsButton({ member, tools, busy, onChange }: MemberToolsProps) {
  const t = useTranslations("teamSettings");
  const [open, setOpen] = useState(false);
  const name = member.name ?? member.email;
  return <><Button aria-label={t("toolsOf", { name })} disabled={busy} onClick={() => setOpen(true)}>{t("tools")}</Button>{open && <LimitDialog name={name} member={member} tools={tools} onClose={() => setOpen(false)} onSave={(limit) => { setOpen(false); onChange(limit); }} />}</>;
}

function LimitDialog({ name, member, tools, onSave, onClose }: { name: string; member: Member; tools: TeamTools; onSave: (limit: ToolLimit | null) => void; onClose: () => void }) {
  const t = useTranslations("teamSettings"), levels = useTranslations("team.levels");
  const before = member.toolLimit ?? USUAL;
  const [value, setValue] = useState<string>(before);
  const level = member.isOwner ? "admin" : member.level, wanted = toLimit(value) ?? tools.usual;
  return (
    <Dialog title={t("toolsOf", { name })} description={t("limitNote")} closeLabel={t("close")} onClose={onClose}
      footer={<><Button onClick={onClose}>{t("cancel")}</Button><Button variant="primary" disabled={value === before} onClick={() => onSave(toLimit(value))}>{t("save")}</Button></>}>
      <div className="grid gap-4">
        {!tools.enabled && <Notice tone="warning">{t("teamIsOff")}</Notice>}
        <ChoiceCards aria-label={t("toolsOf", { name })} value={value} onChange={setValue} options={useLimits({ member, tools })} />
        {ORDER.indexOf(wanted) > ORDER.indexOf(level) && <Notice tone="info">{t("notMoreThan", { level: levels(level) })}</Notice>}
      </div>
    </Dialog>
  );
}

/** The same in the row itself. */
export function MemberToolsSelect({ member, tools, busy, onChange }: MemberToolsProps) {
  const t = useTranslations("teamSettings");
  return <Select aria-label={t("toolsOf", { name: member.name ?? member.email })} value={member.toolLimit ?? USUAL} disabled={busy} options={useLimits({ member, tools })} onChange={(value) => onChange(toLimit(value))} />;
}

/** Why the tools of a person do less in a team than the person. Nothing where they do the same. */
export function OwnToolsNotice({ team }: { team: { name: string; mayWrite: boolean; tools?: { enabled: boolean; may: ToolLimit } } }) {
  const t = useTranslations("teamSettings.own"), { tools, name } = team;
  if (!tools || (tools.enabled && tools.may !== "off" && !(tools.may === "read" && team.mayWrite))) return null;
  return <Notice tone={tools.enabled && tools.may === "read" ? "info" : "warning"}>{t(!tools.enabled ? "teamOff" : tools.may === "off" ? "youOff" : "readOnly", { team: name })}</Notice>;
}
