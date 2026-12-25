"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader } from "@mantine/core";
import { useCogniInstance, useTenant } from "@/modules/tenant/TenantProvider";
import { getMyCapabilities } from "@/modules/permissions/workspaceAdmins";
import { toWorkspaceCapabilities } from "@/modules/permissions/workspaceCapabilities";
import { getSystemGrants, getTeamShares, setShare } from "@/modules/permissions/teamShares";
import { NO_TEAM_ID } from "@/modules/tenant/types";
import { useFilter } from "@/ui/layout/FilterContext";
import { agentDisplayName } from "@/modules/agents/getAgents";
import { trackEvent } from "@/modules/analytics";
import { notifyError } from "@/utils/notifyError";

type SharePermission = "read" | "write";

// Replacing a document takes "delete" as well, which is what a tool that writes does.
const SYSTEM_LEVELS = { none: [], read: ["read"], write: ["read", "write", "delete"] } as const;
type SystemLevel = keyof typeof SYSTEM_LEVELS;

function systemLevel(permissions: readonly string[]): SystemLevel {
  if (permissions.includes("write")) return "write";
  return permissions.includes("read") ? "read" : "none";
}

interface ShareDatasetModalProps {
  datasetId: string;
  datasetName: string;
  onClose: () => void;
  /** Page name used for analytics events. */
  pageName?: string;
}

/**
 * Modal for sharing a dataset: with the whole workspace (grant to the
 * tenant principal — covers all current and future members) or read-only with
 * individual agents and users. Sharing with everyone is for those who manage the
 * workspace; ending it is also for the dataset's owner. What is shared with
 * individuals is tracked only for this session.
 */
export default function ShareDatasetModal({ datasetId, datasetName, onClose, pageName = "Brains" }: ShareDatasetModalProps) {
  const t = useTranslations("share");
  const tErr = useTranslations("errors");
  const { cogniInstance } = useCogniInstance();
  const { tenant } = useTenant();
  const { agents, agentsLoading, agentsError } = useFilter();
  const [sharedWith, setSharedWith] = useState<Set<string>>(new Set());
  const [sharing, setSharing] = useState<string | null>(null);
  const [workspacePermission, setWorkspacePermission] = useState<SharePermission>("write");

  // The tenant is itself a principal, so granting to it covers every current
  // AND future workspace member — nothing runs at member-join time.
  const workspacePrincipalId = tenant && tenant.tenant_id !== NO_TEAM_ID ? tenant.tenant_id : null;

  const queryClient = useQueryClient();
  const workspaceKey = ["dataset-share", workspacePrincipalId];
  const { data: workspace } = useQuery({
    queryKey: workspaceKey,
    queryFn: async () => {
      const [capabilities, shares] = await Promise.all([
        getMyCapabilities(workspacePrincipalId!, cogniInstance!),
        getTeamShares(workspacePrincipalId!, cogniInstance!),
      ]);
      return { canShare: toWorkspaceCapabilities(capabilities).canManageUsers, shares };
    },
    enabled: Boolean(cogniInstance && workspacePrincipalId),
    retry: false,
  });
  const workspaceShare = workspace?.shares.find(({ id }) => id === datasetId);

  const systemKey = ["dataset-system-accounts", datasetId];
  const { data: systemAccounts = [] } = useQuery({
    queryKey: systemKey,
    // Refused to somebody who may not share the dataset, who has nothing to choose here.
    queryFn: () => getSystemGrants(datasetId, cogniInstance!),
    enabled: Boolean(cogniInstance && workspacePrincipalId),
    retry: false,
  });

  function handleSystemAccount(accountId: string, level: string) {
    if (!cogniInstance) return;
    void change(accountId, async () => {
      try {
        await setShare(accountId, datasetId, SYSTEM_LEVELS[level as SystemLevel], cogniInstance);
      } finally {
        await queryClient.invalidateQueries({ queryKey: systemKey });
      }
    });
  }

  async function change(principalId: string, action: () => Promise<unknown>) {
    setSharing(principalId);
    try {
      await action();
    } catch (err) {
      console.error("Share failed:", err);
      notifyError(t("failed"), err, tErr);
    } finally {
      setSharing(null);
    }
  }

  function trackShare(principalId: string, permissions: string) {
    trackEvent({ pageName, eventName: "dataset_shared", additionalProperties: { dataset_id: datasetId, agent_id: principalId, permission: permissions } });
  }

  function handleShare(principalId: string) {
    if (!cogniInstance) return;
    void change(principalId, async () => {
      await cogniInstance.fetch(`/v1/permissions/datasets/${principalId}?permission_name=read`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify([datasetId]),
      });
      trackShare(principalId, "read");
      setSharedWith((prev) => new Set([...prev, principalId]));
    });
  }

  function handleWorkspace(permissions: SharePermission[]) {
    if (!cogniInstance || !workspacePrincipalId) return;
    void change(workspacePrincipalId, async () => {
      try {
        await setShare(workspacePrincipalId, datasetId, permissions, cogniInstance);
        if (permissions.length > 0) trackShare(workspacePrincipalId, permissions.join("+"));
      } finally {
        await queryClient.invalidateQueries({ queryKey: workspaceKey });
      }
    });
  }

  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.3)", backdropFilter: "blur(4px)", WebkitBackdropFilter: "blur(4px)", zIndex: 100, display: "flex", alignItems: "center", justifyContent: "center" }} onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: "rgba(15,15,15,0.92)", backdropFilter: "blur(16px)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 12, padding: 24, width: 480, maxHeight: "70vh", overflow: "auto", display: "flex", flexDirection: "column", gap: 16, boxShadow: "0 20px 60px rgba(0,0,0,0.6)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h2 style={{ fontSize: 18, fontWeight: 700, color: "#EDECEA", margin: 0 }}>{t("title")}</h2>
          <button onClick={onClose} className="cursor-pointer" style={{ background: "none", border: "none", color: "rgba(237,236,234,0.5)", fontSize: 18 }}>&#10005;</button>
        </div>
        <p style={{ fontSize: 13, color: "rgba(237,236,234,0.55)", margin: 0 }}>{t.rich("intro", { name: datasetName, strong: (chunks) => <strong>{chunks}</strong> })}</p>

        {workspacePrincipalId && (
          <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", borderRadius: 8, border: "1px solid rgba(101,16,244,0.45)", background: "rgba(101,16,244,0.08)" }}>
            <div style={{ width: 32, height: 32, borderRadius: 8, background: "#6510F4", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2M9 11a4 4 0 100-8 4 4 0 000 8zM23 21v-2a4 4 0 00-3-3.87M16 3.13a4 4 0 010 7.75" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </div>
            <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 1, minWidth: 0 }}>
              <span style={{ fontSize: 14, fontWeight: 500, color: "#EDECEA" }}>{t("everyone")}</span>
              <span style={{ fontSize: 12, color: "rgba(237,236,234,0.4)" }}>
                {workspaceShare
                  ? t("everyoneHas", { level: t(workspaceShare.permissions.includes("write") ? "canEdit" : "canView") })
                  : t(workspace?.canShare === false ? "managersShare" : "everyoneNote")}
              </span>
            </div>
            {workspaceShare && (
              <button
                onClick={() => handleWorkspace([])}
                disabled={sharing === workspacePrincipalId}
                className="cursor-pointer"
                style={{ background: "none", color: "#EDECEA", border: "1px solid rgba(255,255,255,0.18)", borderRadius: 6, padding: "5px 10px", fontSize: 12, whiteSpace: "nowrap" }}
              >
                {t("stopSharing")}
              </button>
            )}
            {workspace?.canShare && (
              <>
                <select
                  value={workspacePermission}
                  onChange={(e) => setWorkspacePermission(e.target.value as SharePermission)}
                  className="cursor-pointer"
                  style={{ background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.12)", borderRadius: 6, padding: "5px 8px", fontSize: 12, color: "#EDECEA", fontFamily: "inherit" }}
                >
                  <option value="write">{t("canEdit")}</option>
                  <option value="read">{t("canView")}</option>
                </select>
                <button
                  onClick={() => handleWorkspace(
                    // Both, since write alone would let members cognify but not list or query.
                    workspacePermission === "write" ? ["read", "write"] : ["read"],
                  )}
                  disabled={sharing === workspacePrincipalId}
                  className="cursor-pointer hover:bg-[#5A0ED6]"
                  style={{ display: "flex", alignItems: "center", gap: 6, background: "#6510F4", color: "#fff", border: "none", borderRadius: 6, padding: "5px 14px", fontSize: 12, fontWeight: 500 }}
                >
                  {sharing === workspacePrincipalId && <Loader size={12} color="#fff" />}
                  {sharing === workspacePrincipalId ? t("sharing") : t("share")}
                </button>
              </>
            )}
          </div>
        )}

        {systemAccounts.map((account) => (
          <div key={account.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", borderRadius: 8, border: "1px solid rgba(255,255,255,0.08)" }}>
            <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 1, minWidth: 0 }}>
              <span style={{ fontSize: 14, fontWeight: 500, color: "#EDECEA" }}>{account.name}</span>
              <span style={{ fontSize: 12, color: "rgba(237,236,234,0.58)" }}>{t("systemAccount")}</span>
            </div>
            <select
              aria-label={t("accessOf", { name: account.name })}
              value={systemLevel(account.permissions)}
              disabled={sharing === account.id}
              onChange={(e) => handleSystemAccount(account.id, e.target.value)}
              className="cursor-pointer"
              style={{ background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.12)", borderRadius: 6, padding: "5px 8px", fontSize: 12, color: "#EDECEA", fontFamily: "inherit" }}
            >
              <option value="none">{t("notShared")}</option>
              <option value="read">{t("canView")}</option>
              <option value="write">{t("canEditAndDelete")}</option>
            </select>
          </div>
        ))}

        {/* An empty roster is only "nobody to share with" once the fetch has
            actually answered. A pod image without the agents route answers
            404, and reporting that as an empty workspace hides the reason
            per-principal sharing is unavailable. */}
        {/* 0.58 alpha, not the 0.35 used for decorative hints: an error and a
            loading state are load-bearing text, and 0.35 over this panel is
            2.7:1 against a 4.5:1 AA floor. 0.58 is 6.0:1. */}
        {agentsLoading ? (
          <span style={{ fontSize: 13, color: "rgba(237,236,234,0.58)", padding: "16px 0", display: "flex", alignItems: "center", gap: 8 }}>
            <Loader size={12} color="rgba(237,236,234,0.58)" />
            {t("loading")}
          </span>
        ) : agentsError ? (
          <span style={{ fontSize: 13, color: "rgba(237,236,234,0.58)", padding: "16px 0" }}>
            {t("loadFailed")}
          </span>
        ) : agents.length === 0 ? (
          <span style={{ fontSize: 13, color: "rgba(237,236,234,0.35)", padding: "16px 0" }}>{t("nobody")}</span>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
            {agents.map((a) => {
              const isShared = sharedWith.has(a.id);
              const isSharing = sharing === a.id;
              // agentDisplayName, so this modal spells a client exactly as the
              // Activity log beside it does. agent_type arrives lowercase.
              const displayName = a.is_agent ? agentDisplayName(a.agent_type) : a.email;
              const sub = a.is_agent ? a.agent_short_id : (a.email === "default_user@example.com" ? t("owner") : t("user"));
              return (
                <div key={a.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", borderRadius: 8, border: "1px solid rgba(255,255,255,0.08)" }}>
                  <div style={{ width: 32, height: 32, borderRadius: 8, background: a.is_agent ? "#6510F4" : "#3B82F6", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                    <span style={{ fontSize: 11, fontWeight: 700, color: "#fff" }}>{displayName.slice(0, 2).toUpperCase()}</span>
                  </div>
                  <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 1, minWidth: 0 }}>
                    <span style={{ fontSize: 14, fontWeight: 500, color: "#EDECEA" }}>{displayName}</span>
                    <span style={{ fontSize: 12, color: "rgba(237,236,234,0.4)" }}>{sub}</span>
                  </div>
                  {isShared ? (
                    <span style={{ fontSize: 12, color: "#22C55E", fontWeight: 500, display: "flex", alignItems: "center", gap: 4 }}>
                      <svg width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M3.5 8.5L6.5 11.5L12.5 4.5" stroke="#22C55E" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
                      {t("shared")}
                    </span>
                  ) : (
                    <button
                      onClick={() => handleShare(a.id)}
                      disabled={isSharing}
                      className="cursor-pointer hover:bg-[#5A0ED6]"
                      style={{ display: "flex", alignItems: "center", gap: 6, background: "#6510F4", color: "#fff", border: "none", borderRadius: 6, padding: "5px 14px", fontSize: 12, fontWeight: 500 }}
                    >
                      {isSharing && <Loader size={12} color="#fff" />}
                      {isSharing ? t("sharing") : t("share")}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
