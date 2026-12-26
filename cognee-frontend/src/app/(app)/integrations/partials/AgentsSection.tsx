"use client";

import { useTranslations } from "next-intl";
import type { ReactElement } from "react";
import McpConnect from "@/app/(app)/settings/elements/McpConnect";
import { useMcpAccess } from "@/app/(app)/settings/elements/useMcpAccess";
import { useWorkingTeam } from "@/app/(app)/settings/elements/useWorkingTeam";
import { isAgentIntegrationKey } from "@/modules/agents/getAgentConnections";
import { agentCards } from "@/modules/integrations/agentCards";
import SetupConnectorSection from "./SetupConnectorSection";
import { useAgentConnectionStatus } from "./useAgentConnectionStatus";

/**
 * How to connect AI agents. A server with an MCP address to sign in at has one way, the one a
 * team's MCP tab explains; the plugins that are connected already keep their card and status.
 * Any other server shows the steps for each agent.
 */
export default function AgentsSection(): ReactElement | null {
  const t = useTranslations("settings.mcp");
  const tCon = useTranslations("connectors");
  const workingTeam = useWorkingTeam();
  const { data: mcp, isError } = useMcpAccess(workingTeam?.tenant_id ?? null);
  const { connected, lastSeenAt, running, loading } = useAgentConnectionStatus();

  if (isError) return <p role="alert" style={{ fontSize: 14, color: "rgba(237,236,234,0.6)", margin: 0 }}>{t("failed")}</p>;
  if (!mcp) return null;

  const signsIn = mcp.serverUrl !== null && mcp.browserSignIn;
  const cards = agentCards(tCon).filter(({ key }) => !signsIn || (isAgentIntegrationKey(key) && connected[key]));
  return (
    <>
      {signsIn && <McpConnect mcp={mcp} />}
      {cards.length > 0 && <SetupConnectorSection cards={cards} section="agents" connectedKeys={connected} lastSeenByAgent={lastSeenAt} runningAgents={running} loading={loading} />}
    </>
  );
}
