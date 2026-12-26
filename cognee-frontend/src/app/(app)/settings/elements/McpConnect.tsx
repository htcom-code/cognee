"use client";

import { useTranslations } from "next-intl";
import Link from "next/link";
import type { ReactElement } from "react";
import type { McpAccess } from "@/modules/permissions/teamSettings";
import { InlineCodeBlock } from "@/ui/elements/InlineCodeBlock";
import styles from "../SettingsPage.module.css";

/** How to connect an AI tool to this server: the one explanation, for a team's MCP tab and the integrations page. */
export default function McpConnect({ mcp }: { mcp: McpAccess }): ReactElement {
  const t = useTranslations("settings.mcp");
  // The quoted text is what the user replaces, in the words of the MCP server's README.
  const command = `claude mcp add --transport http cognee ${mcp.serverUrl}`
    + (mcp.browserSignIn ? "" : ' --header "Authorization: Bearer <your cognee API key>"');
  return (
    <section className={styles.card}>
      <h2>{t("connect")}</h2>
      {mcp.serverUrl === null ? (
        <p className={styles.subtitle}>{t("noAddress")}</p>
      ) : (
        <>
          <p className={styles.subtitle}>
            {mcp.browserSignIn
              ? t("signInNote")
              : t.rich("keyNote", { link: (chunks) => <Link href="/api-keys" style={{ color: "#BC9BFF" }}>{chunks}</Link> })}
          </p>
          <div className={styles.section}>
            <h3 className={styles.label}>{t("address")}</h3>
            <InlineCodeBlock code={mcp.serverUrl} />
          </div>
          <div className={styles.section}>
            <h3 className={styles.label}>{t("claudeCode")}</h3>
            <InlineCodeBlock code={command} />
          </div>
        </>
      )}
    </section>
  );
}
