"use client";

import { useTranslations } from "next-intl";
import type { SameNameSkill } from "@/modules/skills/findSameNameSkills";

interface SameNameConfirmProps {
  name: string;
  skills: SameNameSkill[];
  onCancel: () => void;
  onConfirm: () => void;
}

/** Takes the place of a skill dialog's footer while it asks about skills of the same name. */
export default function SameNameConfirm({ name, skills, onCancel, onConfirm }: SameNameConfirmProps) {
  const t = useTranslations("skills");
  return (
    <div
      role="alertdialog"
      aria-labelledby="same-name-title"
      aria-describedby="same-name-list"
      style={{ display: "flex", flexDirection: "column", gap: 10, padding: "14px 20px", borderTop: "1px solid rgba(251,191,36,0.5)", background: "rgba(251,191,36,0.08)" }}
    >
      <span id="same-name-title" style={{ fontSize: 13, fontWeight: 600, color: "#FCD34D", overflowWrap: "anywhere" }}>{t("sameNameTitle", { name })}</span>
      <ul id="same-name-list" style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 4, maxHeight: 120, overflowY: "auto", fontSize: 12, color: "#EDECEA", overflowWrap: "anywhere" }}>
        {skills.map((s) => (
          <li key={s.datasetId}>{t(s.replaced ? "sameNameReplaced" : "sameNameBeside", { dataset: s.datasetName })}</li>
        ))}
      </ul>
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
        <button onClick={onCancel} autoFocus
          style={{ background: "transparent", border: "1px solid rgba(255,255,255,0.2)", borderRadius: 8, padding: "8px 16px", fontSize: 13, color: "rgba(237,236,234,0.8)", cursor: "pointer", fontFamily: "inherit" }}>
          {t("goBack")}
        </button>
        <button onClick={onConfirm}
          style={{ background: "#EF4444", border: "none", borderRadius: 8, padding: "8px 16px", fontSize: 13, fontWeight: 500, color: "#fff", cursor: "pointer", fontFamily: "inherit" }}>
          {t(skills.some((s) => s.replaced) ? "replace" : "addAnyway")}
        </button>
      </div>
    </div>
  );
}
