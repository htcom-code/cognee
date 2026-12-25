"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { Loader } from "@mantine/core";
import { useCogniInstance, useTenant } from "@/modules/tenant/TenantProvider";
import { NO_TEAM_ID } from "@/modules/tenant/types";
import { useFilter } from "@/ui/layout/FilterContext";
import { agentDisplayName } from "@/modules/agents/getAgents";
import { trackEvent } from "@/modules/analytics";
import { notifyError } from "@/utils/notifyError";

type SharePermission = "read" | "write";
const BEYOND_READ = ["share", "delete", "write"] as const;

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
 * individual agents and users. Shared between the Datasets list and the dataset
 * detail page. Sharing is optimistic — the backend has no "list existing
 * shares" endpoint yet, so the shared set is tracked only for this session.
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

  function changePermission(method: "POST" | "DELETE", principalId: string, permission: string) {
    return cogniInstance?.fetch(`/v1/permissions/datasets/${principalId}?permission_name=${permission}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify([datasetId]),
    });
  }

  async function handleShare(principalId: string, permissions: SharePermission[] = ["read"], revoked: readonly string[] = []) {
    if (!cogniInstance) return;
    setSharing(principalId);
    try {
      for (const permission of revoked) await changePermission("DELETE", principalId, permission);
      for (const permission of permissions) await changePermission("POST", principalId, permission);
      trackEvent({ pageName, eventName: "dataset_shared", additionalProperties: { dataset_id: datasetId, agent_id: principalId, permission: permissions.join("+") } });
      setSharedWith((prev) => new Set([...prev, principalId]));
    } catch (err) {
      console.error("Share failed:", err);
      notifyError(t("failed"), err, tErr);
    } finally {
      setSharing(null);
    }
  }

  function handleShareWithWorkspace() {
    if (!workspacePrincipalId) return;
    // "Can edit" grants read alongside write — the ACL stores them as separate
    // permissions, and write alone would let members cognify but not list/query.
    // "Can view" takes back what an earlier share gave beyond reading.
    if (workspacePermission === "write") handleShare(workspacePrincipalId, ["read", "write"]);
    else handleShare(workspacePrincipalId, ["read"], BEYOND_READ);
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
              <span style={{ fontSize: 12, color: "rgba(237,236,234,0.4)" }}>{t("everyoneNote")}</span>
            </div>
            {sharedWith.has(workspacePrincipalId) ? (
              <span style={{ fontSize: 12, color: "#22C55E", fontWeight: 500, display: "flex", alignItems: "center", gap: 4 }}>
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M3.5 8.5L6.5 11.5L12.5 4.5" stroke="#22C55E" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
                {t("shared")}
              </span>
            ) : (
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
                  onClick={handleShareWithWorkspace}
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
