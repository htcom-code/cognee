"use client";

import { useTranslations } from "next-intl";
import type { ReactElement } from "react";
import { TrackPageView } from "@/modules/analytics";
import { agentCards } from "@/modules/integrations/agentCards";
import { automationCards } from "@/modules/integrations/automationCards";
import SetupConnectorSection from "./partials/SetupConnectorSection";
import GoogleIntegrationsSection from "./partials/GoogleIntegrationsSection";
import MoreDataSourcesSection from "./partials/MoreDataSourcesSection";
import { useAgentConnectionStatus } from "./partials/useAgentConnectionStatus";

/**
 * Open-source integrations page. The hosted page lists connector cards that
 * talk to the cloud control plane; the SDK has no control plane, one user, and
 * its own integrations router, so the data sources here are the ones that
 * router serves (GoogleIntegrationsSection, owned by this repo).
 */
const PAGE_MAX_WIDTH = 1440;

export default function IntegrationsPage(): ReactElement {
  const t = useTranslations("integrations");
  const tCon = useTranslations("connectors");
  const { connected: agentConnectionStatus, lastSeenAt, running, loading: agentConnectionsLoading } = useAgentConnectionStatus();

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", overflowY: "auto" }}>
      <TrackPageView page="Integrations" />

      <div style={{ maxWidth: PAGE_MAX_WIDTH, margin: "0 auto", width: "100%", padding: "24px 32px 40px", display: "flex", flexDirection: "column", gap: 40 }}>

        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div>
            <h1 style={{ fontSize: 18, fontWeight: 700, color: "#EDECEA", margin: "0 0 4px", letterSpacing: "-0.01em" }}>{t("agents")}</h1>
            <p style={{ fontSize: 14, color: "rgba(237,236,234,0.55)", margin: 0 }}>{t("agentsNote")}</p>
          </div>
          <SetupConnectorSection cards={agentCards(tCon)} section="agents" connectedKeys={agentConnectionStatus} lastSeenByAgent={lastSeenAt} runningAgents={running} loading={agentConnectionsLoading} />
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div>
            <h2 style={{ fontSize: 18, fontWeight: 700, color: "#EDECEA", margin: "0 0 4px", letterSpacing: "-0.01em" }}>{t("automation")}</h2>
            <p style={{ fontSize: 14, color: "rgba(237,236,234,0.55)", margin: 0 }}>{t("automationNote")}</p>
          </div>
          <SetupConnectorSection cards={automationCards(tCon)} section="automation" />
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div>
            <h2 style={{ fontSize: 18, fontWeight: 700, color: "#EDECEA", margin: "0 0 4px", letterSpacing: "-0.01em" }}>{t("sources")}</h2>
            <p style={{ fontSize: 14, color: "rgba(237,236,234,0.55)", margin: 0 }}>{t("sourcesNote")}</p>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))", gap: 16 }}>
            <GoogleIntegrationsSection />
          </div>
        </div>

        <MoreDataSourcesSection />

      </div>
    </div>
  );
}
