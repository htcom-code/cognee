"use client";

import { useTranslations } from "next-intl";
import { useState, type ReactElement, type ReactNode } from "react";
import ModalShell from "@/ui/elements/ModalShell";
import { modalHintStyle, modalTitleStyle } from "@/ui/elements/modalStyles";
import { ghostButtonStyle, inputStyle, primaryButtonStyle } from "@/ui/elements/panelTokens";

interface DecisionDialogProps {
  title: string;
  note: string;
  confirm: string;
  /** What else there is to choose. */
  children?: ReactNode;
  asksReason?: boolean;
  onConfirm: (reason: string | null) => void;
  onClose: () => void;
}

/** Asks once more before a decision, with room for a reason that the person will see. */
export default function DecisionDialog({ title, note, confirm, children, asksReason = true, onConfirm, onClose }: DecisionDialogProps): ReactElement {
  const t = useTranslations("settings");
  const [reason, setReason] = useState("");
  return (
    <ModalShell onClose={onClose} label={title}>
      <h2 style={modalTitleStyle}>{title}</h2>
      <p style={modalHintStyle}>{note}</p>
      {children}
      {asksReason && <label className="flex flex-col gap-1" style={{ fontSize: 14 }}>
        {t("decision.reason")}
        <textarea rows={3} style={{ ...inputStyle, width: "100%", height: "auto", resize: "vertical" }} value={reason}
          onChange={(event) => setReason(event.target.value)} />
      </label>}
      <div className="flex gap-2" style={{ justifyContent: "flex-end" }}>
        <button type="button" style={ghostButtonStyle} onClick={onClose}>{t("members.cancel")}</button>
        <button type="button" style={primaryButtonStyle}
          onClick={() => {
            onConfirm(reason.trim() || null);
            onClose();
          }}>
          {confirm}
        </button>
      </div>
    </ModalShell>
  );
}
