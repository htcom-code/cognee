"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import type { ReactElement } from "react";
import { InfoBox } from "@/modules/integrations/connectorHelpers";
import { useCogniInstance } from "@/modules/tenant/TenantProvider";
import { isCloudEnvironment } from "@/utils";

/**
 * Above setup steps that write a key into a command. Cognee Cloud fills in the workspace's
 * key. A self-hosted server shows a key only when it is created, so the steps carry
 * "your-api-key" there and the person puts in their own.
 */
export function ApiKeyNote(): ReactElement | null {
  const t = useTranslations("connectors");
  const { apiKey, isInitializing } = useCogniInstance();
  if (apiKey || isInitializing || isCloudEnvironment()) return null;
  return (
    <div style={{ padding: "14px 20px 0" }}>
      <InfoBox>
        {t.rich("apiKeyNote", {
          b: (chunks) => <b style={{ color: "#EDECEA" }}>{chunks}</b>,
          link: (chunks) => <Link href="/api-keys" style={{ color: "#BC9BFF" }}>{chunks}</Link>,
        })}
      </InfoBox>
    </div>
  );
}
