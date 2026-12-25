"use client";

import { useTranslations } from "next-intl";
import type { ReactElement } from "react";
import ModalShell from "@/ui/elements/ModalShell";
import { modalTitleStyle } from "@/ui/elements/modalStyles";
import { useAccount } from "@/modules/accounts/useAccount";
import AccountWidget from "./AccountWidget";
import LanguageWidget from "./LanguageWidget";
import MyTeamRequests from "./MyTeamRequests";
import SecurityWidget from "./SecurityWidget";

/** The signed-in person's own settings on a self-hosted server. */
export default function ProfileDialog({ onClose }: { onClose: () => void }): ReactElement {
  const t = useTranslations("settings");
  const { data: account } = useAccount();
  return (
    <ModalShell onClose={onClose} width={560} label={t("profile.title")} aboveHeader>
      <div className="flex items-center justify-between">
        <h2 style={modalTitleStyle}>{t("profile.title")}</h2>
        <button type="button" onClick={onClose} aria-label={t("profile.close")} className="cursor-pointer"
          style={{ background: "none", border: "none", color: "rgba(237,236,234,0.6)", fontSize: 18 }}>&#10005;</button>
      </div>
      <AccountWidget />
      {account?.approvalRequired && <MyTeamRequests />}
      <SecurityWidget />
      <LanguageWidget />
    </ModalShell>
  );
}
