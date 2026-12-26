"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader } from "@mantine/core";
import { useCogniInstance, useTenant } from "@/modules/tenant/TenantProvider";
import { getMyCapabilities } from "@/modules/permissions/workspaceAdmins";
import { toWorkspaceCapabilities } from "@/modules/permissions/workspaceCapabilities";
import { getTeamShares, setShare } from "@/modules/permissions/teamShares";
import { NO_TEAM_ID } from "@/modules/tenant/types";
import PersonalShares from "@/ui/elements/PersonalShares";
import { trackEvent } from "@/modules/analytics";
import { notifyError } from "@/utils/notifyError";

type SharePermission = "read" | "write";

interface ShareDatasetModalProps {
  datasetId: string;
  datasetName: string;
  onClose: () => void;
  /** Page name used for analytics events. */
  pageName?: string;
}

/**
 * Modal for sharing a dataset: with the whole workspace (grant to the
 * tenant principal — covers all current and future members) or with single
 * people, agents and system accounts (PersonalShares). Sharing with everyone is for
 * those who manage the workspace; ending it is also for the dataset's owner.
 */
export default function ShareDatasetModal({ datasetId, datasetName, onClose, pageName = "Brains" }: ShareDatasetModalProps) {
  const t = useTranslations("share");
  const tErr = useTranslations("errors");
  const { cogniInstance } = useCogniInstance();
  const { tenant } = useTenant();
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
      <div role="dialog" aria-label={t("title")} onClick={(e) => e.stopPropagation()} style={{ background: "rgba(15,15,15,0.92)", backdropFilter: "blur(16px)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 12, padding: 24, width: 480, maxHeight: "70vh", overflow: "auto", display: "flex", flexDirection: "column", gap: 16, boxShadow: "0 20px 60px rgba(0,0,0,0.6)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h2 style={{ fontSize: 18, fontWeight: 700, color: "#EDECEA", margin: 0 }}>{t("title")}</h2>
          <button onClick={onClose} aria-label={t("close")} className="cursor-pointer" style={{ background: "none", border: "none", color: "rgba(237,236,234,0.5)", fontSize: 18 }}>&#10005;</button>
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

        <PersonalShares datasetId={datasetId} onShared={trackShare} onLeft={onClose} />
      </div>
    </div>
  );
}
