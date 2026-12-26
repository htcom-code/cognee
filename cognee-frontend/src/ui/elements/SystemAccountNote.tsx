"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import type { ReactElement } from "react";
import { useAccount } from "@/modules/accounts/useAccount";
import { InfoBox } from "@/modules/integrations/connectorHelpers";

/** Above the steps for an automation: a key that does not stop with a person, for those who can make one. */
export function SystemAccountNote(): ReactElement | null {
  const t = useTranslations("connectors");
  const { data: account } = useAccount();
  // The page that makes them is there with approval of accounts only.
  if (!account?.isAdministrator || !account.approvalRequired) return null;
  return (
    <div style={{ padding: "14px 20px 0" }}>
      <InfoBox>{t.rich("systemAccountNote", { link: (chunks) => <Link href="/settings/accounts/system" style={{ color: "#BC9BFF" }}>{chunks}</Link> })}</InfoBox>
    </div>
  );
}
