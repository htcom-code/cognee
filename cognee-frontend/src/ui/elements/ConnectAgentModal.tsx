"use client";

import { useTranslations } from "next-intl";
import type { ReactElement } from "react";
import ConnectAgent from "@/app/(app)/settings/elements/ConnectAgent";
import ModalShell from "@/ui/elements/ModalShell";
import { modalTitleStyle } from "@/ui/elements/modalStyles";

/** In place of the steps for one agent, on a server where every AI tool connects by signing in. */
export default function ConnectAgentModal({ name, onClose }: { name: string; onClose: () => void }): ReactElement {
  const t = useTranslations("connectors");
  const title = t("connectName", { name });
  return (
    <ModalShell onClose={onClose} width={560} label={title}>
      <div className="flex items-center justify-between">
        <h2 style={modalTitleStyle}>{title}</h2>
        <button type="button" onClick={onClose} aria-label={t("close")} className="cursor-pointer"
          style={{ background: "none", border: "none", color: "rgba(237,236,234,0.6)", fontSize: 18 }}>&#10005;</button>
      </div>
      <ConnectAgent>{null}</ConnectAgent>
    </ModalShell>
  );
}
