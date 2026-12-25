"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState, useEffect } from "react";
import { useCogniInstance, useTenant } from "@/modules/tenant/TenantProvider";
import { NO_TEAM_ID } from "@/modules/tenant/types";
import UpgradeBanner from "@/ui/elements/UpgradeBanner";
import PageLoading from "@/ui/elements/PageLoading";
import SkeletonBar from "@/ui/elements/SkeletonBar";
import DeleteConfirmModal from "@/ui/elements/DeleteConfirmModal";
import ModalShell from "@/ui/elements/ModalShell";
import getApiKeys, { type ApiKey } from "@/modules/apiKeys/getApiKeys";
import createApiKey from "@/modules/apiKeys/createAPIKey";
import deleteApiKey from "@/modules/apiKeys/deleteAPIKey";
import getMyUserId from "@/modules/apiKeys/getMyUserId";
import { TrackPageView, trackEvent } from "@/modules/analytics";
import { isCloudEnvironment } from "@/utils";
import { notifications } from "@mantine/notifications";
import { errorText } from "@/i18n/errorText";
import { notifyError } from "@/utils/notifyError";
import { formatDateTime } from "@/utils/formatDate";

function StatusDot({ label, ready }: { label: string; ready: boolean }) {
  return (
    <span style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "rgba(237,236,234,0.55)" }}>
      <span style={{ width: 7, height: 7, borderRadius: "50%", background: ready ? "#22C55E" : "rgba(237,236,234,0.25)", transition: "background 300ms ease" }} />
      {label}
    </span>
  );
}

const MONO = 'ui-monospace, Menlo, Monaco, "Cascadia Mono", "Segoe UI Mono", "Roboto Mono", monospace';

function CopyIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
      <path d="M3.5 8.5L6.5 11.5L12.5 4.5" stroke="#22C55E" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export default function ApiKeysPage() {
  const tErr = useTranslations("errors");
  const t = useTranslations("apiKeys");
  const tNav = useTranslations("navigation");
  const locale = useLocale();
  const { cogniInstance, serviceUrl, isInitializing } = useCogniInstance();
  const { tenant, hasAccess, tenantReady } = useTenant();
  const isCloud = isCloudEnvironment();
  // Both providers resolve serviceUrl; a build-time fallback would ignore runtime config.
  const baseUrl = serviceUrl;
  const urlProvisioning = isCloud && !serviceUrl;
  const [keys, setKeys] = useState<ApiKey[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  // The new key, in full. It is held only until the person closes the dialog.
  const [createdKey, setCreatedKey] = useState<string | null>(null);
  const [keyCopied, setKeyCopied] = useState(false);
  const [keyToRevoke, setKeyToRevoke] = useState<ApiKey | null>(null);
  const [revoking, setRevoking] = useState(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newName, setNewName] = useState("");
  // Separate from the Mantine toast: a toast auto-dismisses after a few
  // seconds, so a slow reader (or a screenshot taken later, e.g. by a CI
  // timeout) sees an open modal with no visible reason why nothing happened.
  // This is what actually made a genuine backend failure look like a silent
  // hang in CLO-816: the request had already failed and been reported, the
  // toast had simply already disappeared by the time anything looked.
  const [createError, setCreateError] = useState<string | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [keysWarmed, setKeysWarmed] = useState(false);

  // Keys exist in the management API as soon as the workspace does, but are
  // only actually usable against the tenant pod once it's warm — nudge the
  // "API Keys" indicator a couple seconds behind "Workspace" so it never
  // flashes green before requests would really succeed.
  useEffect(() => {
    if (!tenantReady) { setKeysWarmed(false); return; }
    const id = setTimeout(() => setKeysWarmed(true), 2000);
    return () => clearTimeout(id);
  }, [tenantReady]);

  // Use tenant ID from context (set during provisioning), not from /users/me
  const tenantId = tenant && tenant.tenant_id !== NO_TEAM_ID ? tenant.tenant_id : null;
  const isDev = serviceUrl?.includes("dev-aws") || serviceUrl?.includes("dev.cloud");
  const apiDocsUrl = serviceUrl ? `${serviceUrl}/docs` : null;

  useEffect(() => {
    if (isInitializing) return;
    loadKeys();
    // Fetch user ID from control plane (not tenant pod)
    getMyUserId().then((id) => { if (id) setUserId(id); }).catch((err) => console.error("Failed to fetch user id:", err));
  }, [cogniInstance, isInitializing]);

  async function loadKeys() {
    try {
      setKeys(await getApiKeys());
      setLoadError(null);
    } catch (err) {
      console.error("Failed to list API keys:", err);
      setLoadError(errorText(err instanceof Error ? err.message : String(err), tErr));
    } finally {
      setLoading(false);
    }
  }

  async function handleCreate() {
    const name = newName.trim();
    if (!name) return;
    setCreating(true);
    setCreateError(null);
    try {
      const result = await createApiKey({ name });
      if (!result.ok) {
        const reason = errorText(result.error, tErr);
        setCreateError(reason);
        notifications.show({ title: t("createFailed"), message: reason, color: "red" });
        return;
      }
      trackEvent({ pageName: "API Keys", eventName: "api_key_created", additionalProperties: { key_name: name } });
      setNewName("");
      setShowCreateModal(false);
      setKeyCopied(false);
      setCreatedKey(result.key.key);
      await loadKeys();
    } catch (err) {
      console.error("Failed to create key:", err);
      const message = t("createError");
      setCreateError(message);
      notifications.show({ title: t("createFailed"), message, color: "red" });
    } finally {
      setCreating(false);
    }
  }

  async function handleRevoke(id: string) {
    setRevoking(true);
    try {
      await deleteApiKey(id);
      trackEvent({ pageName: "API Keys", eventName: "api_key_revoked", additionalProperties: { key_id: id } });
      setKeys((prev) => prev.filter((k) => k.id !== id));
    } catch (err) {
      console.error("Failed to revoke key:", err);
      notifyError(t("revokeFailed"), err, tErr);
      // Somebody may have revoked it in another window: show what is left.
      await loadKeys();
    } finally {
      setRevoking(false);
      setKeyToRevoke(null);
    }
  }

  async function handleCopy(key: string) {
    try {
      // Throws as well when the page is not served over HTTPS: there is no clipboard then.
      await navigator.clipboard.writeText(key);
      trackEvent({ pageName: "API Keys", eventName: "api_key_copied" });
      setKeyCopied(true);
    } catch (err) {
      console.error("Failed to copy API key:", err);
      notifications.show({ title: t("copyFailed"), message: t("copyFailedNote"), color: "red" });
    }
  }

  if (isInitializing) {
    return (
      <><TrackPageView page="API Keys" /><PageLoading name={tNav("apiKeys")} /></>
    );
  }

  return (
    <div style={{ padding: 32, display: "flex", flexDirection: "column", gap: 24 }}>
      {!hasAccess && <UpgradeBanner />}
      {/* Header */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <h1 style={{ fontSize: 20, fontWeight: 300, color: "#EDECEA", margin: 0, fontFamily: '"TWKLausanne", sans-serif' }}>{t("title")}</h1>
          <span style={{ fontSize: 14, color: "rgba(237,236,234,0.55)" }}>{t("subtitle")}</span>
        </div>
        <button
          onClick={() => { trackEvent({ pageName: "API Keys", eventName: "api_key_create_clicked" }); setShowCreateModal(true); }}
          disabled={!hasAccess}
          data-testid="api-key-create-open"
          className="cursor-pointer hover:bg-[#5A0ED6]"
          style={{ background: hasAccess ? "#6510F4" : "rgba(255,255,255,0.08)", color: hasAccess ? "#fff" : "rgba(237,236,234,0.35)", border: "none", borderRadius: 6, padding: "8px 16px", fontSize: 13, fontWeight: 500, display: "flex", alignItems: "center", gap: 6, cursor: hasAccess ? "pointer" : "not-allowed" }}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>
          {t("createNew")}
        </button>
      </div>

      {/* Create modal */}
      {showCreateModal && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", backdropFilter: "blur(4px)", WebkitBackdropFilter: "blur(4px)", zIndex: 100, display: "flex", alignItems: "center", justifyContent: "center" }} onClick={() => { setShowCreateModal(false); setCreateError(null); }}>
          <div onClick={(e) => e.stopPropagation()} style={{ background: "rgba(15,15,15,0.92)", backdropFilter: "blur(16px)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 12, padding: 24, width: 420, display: "flex", flexDirection: "column", gap: 16, boxShadow: "0 16px 48px rgba(0,0,0,0.4)" }}>
            <h2 style={{ fontSize: 18, fontWeight: 700, color: "#EDECEA", margin: 0 }}>{t("createTitle")}</h2>
            <p style={{ fontSize: 13, color: "rgba(237,236,234,0.55)", margin: 0 }}>{t("nameHint")}</p>
            <input
              autoFocus
              data-testid="api-key-name-input"
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") handleCreate(); }}
              placeholder={t("namePlaceholder")}
              style={{ width: "100%", height: 40, background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.12)", borderRadius: 8, paddingInline: 14, fontSize: 14, color: "#EDECEA", fontFamily: "inherit", outline: "none", boxSizing: "border-box" }}
              onFocus={(e) => { e.target.style.borderColor = "#6510F4"; e.target.style.boxShadow = "0 0 0 3px rgba(188,155,255,0.10)"; }}
              onBlur={(e) => { e.target.style.borderColor = "rgba(255,255,255,0.12)"; e.target.style.boxShadow = "none"; }}
            />
            {createError && (
              <p data-testid="api-key-create-error" style={{ fontSize: 13, color: "#F87171", margin: 0 }}>
                {createError}
              </p>
            )}
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button onClick={() => { setShowCreateModal(false); setNewName(""); setCreateError(null); }} className="cursor-pointer" style={{ background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 8, padding: "8px 16px", fontSize: 13, fontWeight: 500, color: "rgba(237,236,234,0.7)", fontFamily: "inherit" }}>{t("cancel")}</button>
              <button onClick={handleCreate} disabled={creating || !newName.trim()} data-testid="api-key-create-submit" className="cursor-pointer" style={{ background: newName.trim() ? "#6510F4" : "rgba(255,255,255,0.08)", border: "none", borderRadius: 8, padding: "8px 16px", fontSize: 13, fontWeight: 500, color: newName.trim() ? "#fff" : "rgba(237,236,234,0.35)", fontFamily: "inherit" }}>
                {creating ? t("creating") : t("create")}
              </button>
            </div>
          </div>
        </div>
      )}

      {keyToRevoke && (
        <DeleteConfirmModal
          title={t("revokeTitle")}
          message={t.rich("revokeQuestion", {
            name: keyToRevoke.name || t("unnamed"),
            label: keyToRevoke.label ?? "****",
            b: (chunks) => <strong>{chunks}</strong>,
            code: (chunks) => <span className="cs-mask" data-cs-mask="true" style={{ fontFamily: MONO }}>{chunks}</span>,
          })}
          confirmLabel={t("revoke")}
          busy={revoking}
          onCancel={() => { if (!revoking) setKeyToRevoke(null); }}
          onConfirm={() => handleRevoke(keyToRevoke.id)}
        />
      )}

      {/* Closed only by its button: a click beside it would lose the key for good. */}
      {createdKey && (
        <ModalShell onClose={() => {}} width={520} label={t("created")}>
          <h2 style={{ fontSize: 18, fontWeight: 700, color: "#EDECEA", margin: 0 }}>{t("created")}</h2>
          <p style={{ fontSize: 13, color: "rgba(237,236,234,0.7)", margin: 0, lineHeight: "20px" }}>{t("copyNow")}</p>
          <div className="cs-mask" data-cs-mask="true" data-testid="api-key-new-value" style={{ background: "rgba(34,197,94,0.15)", border: "1px solid rgba(34,197,94,0.4)", borderRadius: 6, padding: "10px 12px", fontSize: 13, color: "#22C55E", fontFamily: MONO, wordBreak: "break-all" }}>{createdKey}</div>
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <button onClick={() => handleCopy(createdKey)} className="cursor-pointer" style={{ display: "flex", alignItems: "center", gap: 6, background: "#6510F4", border: "none", borderRadius: 8, padding: "8px 16px", fontSize: 13, fontWeight: 500, color: "#fff", fontFamily: "inherit" }}>
              {keyCopied ? <CheckIcon /> : <CopyIcon />}
              {keyCopied ? t("keyCopied") : t("copyKey")}
            </button>
            <button onClick={() => setCreatedKey(null)} className="cursor-pointer" style={{ background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 8, padding: "8px 16px", fontSize: 13, fontWeight: 500, color: "rgba(237,236,234,0.7)", fontFamily: "inherit" }}>{t("keySaved")}</button>
          </div>
        </ModalShell>
      )}

      {/* Connection details */}
      <div style={{ background: "rgba(255,255,255,0.06)", backdropFilter: "blur(12px)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 12, padding: "20px 24px", display: "flex", flexDirection: "column", gap: 16 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#6510F4" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 8h1a4 4 0 010 8h-1" /><path d="M6 8H5a4 4 0 000 8h1" /><line x1="8" y1="12" x2="16" y2="12" /></svg>
          <span style={{ fontSize: 14, fontWeight: 700, color: "#EDECEA" }}>{t("details")}</span>
          <span style={{ fontSize: 12, color: "rgba(237,236,234,0.35)" }}>{t("detailsNote")}</span>
        </div>

        <div style={{ display: "flex", gap: 16 }}>
          {/* API Base URL */}
          <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 6 }}>
            <span style={{ fontSize: 12, fontWeight: 500, color: "rgba(237,236,234,0.55)" }}>{t("baseUrl")}</span>
            <div style={{ display: "flex", alignItems: "center", gap: 8, background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 8, padding: "10px 14px" }}>
              {urlProvisioning ? (
                <span style={{ flex: 1 }}><SkeletonBar width={220} height={12} /></span>
              ) : (
                <span style={{ fontSize: 13, color: "#EDECEA", fontFamily: 'ui-monospace, Menlo, Monaco, "Cascadia Mono", "Segoe UI Mono", "Roboto Mono", monospace', flex: 1, wordBreak: "break-all" }}>{baseUrl}</span>
              )}
              {!urlProvisioning && baseUrl && <CopyBtn id="url" text={baseUrl} copiedField={copiedField} setCopiedField={setCopiedField} />}
            </div>
          </div>

          {/* Tenant ID */}
          <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 6 }}>
            <span style={{ fontSize: 12, fontWeight: 500, color: "rgba(237,236,234,0.55)" }}>{t("tenantId")}</span>
            <div style={{ display: "flex", alignItems: "center", gap: 8, background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 8, padding: "10px 14px" }}>
              {tenantId ? (
                <>
                  <span style={{ fontSize: 13, color: "#EDECEA", fontFamily: 'ui-monospace, Menlo, Monaco, "Cascadia Mono", "Segoe UI Mono", "Roboto Mono", monospace', flex: 1, wordBreak: "break-all" }}>{tenantId}</span>
                  <CopyBtn id="tenant" text={tenantId} copiedField={copiedField} setCopiedField={setCopiedField} />
                </>
              ) : isCloud ? (
                <span style={{ flex: 1 }}><SkeletonBar width={180} height={12} /></span>
              ) : (
                <span style={{ fontSize: 13, color: "rgba(237,236,234,0.35)", fontFamily: 'ui-monospace, Menlo, Monaco, "Cascadia Mono", "Segoe UI Mono", "Roboto Mono", monospace', fontStyle: "italic" }}>{t("noTenant")}</span>
              )}
            </div>
          </div>

          {/* User ID */}
          <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 6 }}>
            <span style={{ fontSize: 12, fontWeight: 500, color: "rgba(237,236,234,0.55)" }}>{t("userId")}</span>
            <div style={{ display: "flex", alignItems: "center", gap: 8, background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 8, padding: "10px 14px" }}>
              {userId ? (
                <>
                  <span style={{ fontSize: 13, color: "#EDECEA", fontFamily: 'ui-monospace, Menlo, Monaco, "Cascadia Mono", "Segoe UI Mono", "Roboto Mono", monospace', flex: 1, wordBreak: "break-all" }}>{userId}</span>
                  <CopyBtn id="user" text={userId} copiedField={copiedField} setCopiedField={setCopiedField} />
                </>
              ) : (
                <SkeletonBar width={220} />
              )}
            </div>
          </div>
        </div>

        {/* Auth header hint */}
        <div style={{ display: "flex", alignItems: "center", gap: 8, background: "#18181B", borderRadius: 8, padding: "10px 16px" }}>
          <span style={{ fontSize: 12, color: "rgba(237,236,234,0.65)", fontFamily: 'ui-monospace, Menlo, Monaco, "Cascadia Mono", "Segoe UI Mono", "Roboto Mono", monospace', flex: 1 }}>X-Api-Key: {"<your-api-key>"}{isCloud && tenantId ? `  •  X-Tenant-Id: ${tenantId}` : ""}</span>
          <CopyBtn id="header" text={`X-Api-Key: <your-api-key>${isCloud && tenantId ? `\nX-Tenant-Id: ${tenantId}` : ""}`} copiedField={copiedField} setCopiedField={setCopiedField} light />
        </div>
      </div>

      {/* Documentation links */}
      <div style={{ display: "flex", gap: 12 }}>
        {isCloud && <a
          href={isDev ? "https://api.dev-aws.cognee.ai/docs" : "https://api.aws.cognee.ai/docs"}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => trackEvent({ pageName: "API Keys", eventName: "click_out", additionalProperties: { target_url: isDev ? "https://api.dev-aws.cognee.ai/docs" : "https://api.aws.cognee.ai/docs" } })}
          style={{ flex: 1, display: "flex", alignItems: "center", gap: 10, background: "rgba(255,255,255,0.06)", backdropFilter: "blur(12px)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 10, padding: "14px 18px", textDecoration: "none", transition: "border-color 150ms" }}
          className="hover:border-[#6510F4]"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#6510F4" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}><path d="M2 3h6a4 4 0 014 4v14a3 3 0 00-3-3H2z" /><path d="M22 3h-6a4 4 0 00-4 4v14a3 3 0 013-3h7z" /></svg>
          <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
            <span style={{ fontSize: 13, fontWeight: 500, color: "#EDECEA" }}>{t("reference")}</span>
            <span style={{ fontSize: 12, color: "rgba(237,236,234,0.35)" }}>{t("referenceNote")}</span>
          </div>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="rgba(237,236,234,0.35)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ marginLeft: "auto", flexShrink: 0 }}><path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6" /><polyline points="15 3 21 3 21 9" /><line x1="10" y1="14" x2="21" y2="3" /></svg>
        </a>}
        {apiDocsUrl && (
          <a
            href={apiDocsUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => trackEvent({ pageName: "API Keys", eventName: "click_out", additionalProperties: { target_url: apiDocsUrl! } })}
            style={{ flex: 1, display: "flex", alignItems: "center", gap: 10, background: "rgba(255,255,255,0.06)", backdropFilter: "blur(12px)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 10, padding: "14px 18px", textDecoration: "none", transition: "border-color 150ms" }}
            className="hover:border-[#6510F4]"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#6510F4" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}><rect x="2" y="3" width="20" height="14" rx="2" ry="2" /><line x1="8" y1="21" x2="16" y2="21" /><line x1="12" y1="17" x2="12" y2="21" /></svg>
            <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
              <span style={{ fontSize: 13, fontWeight: 500, color: "#EDECEA" }}>{t("tenantReference")}</span>
              <span style={{ fontSize: 12, color: "rgba(237,236,234,0.35)" }}>{t("tenantReferenceNote")}</span>
            </div>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="rgba(237,236,234,0.35)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ marginLeft: "auto", flexShrink: 0 }}><path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6" /><polyline points="15 3 21 3 21 9" /><line x1="10" y1="14" x2="21" y2="3" /></svg>
          </a>
        )}
      </div>

      {/* Info banner */}
      <div style={{ display: "flex", gap: 10, background: "rgba(60,20,140,0.7)", backdropFilter: "blur(12px)", border: "1px solid rgba(188,155,255,0.35)", borderRadius: 8, padding: "14px 16px", alignItems: "flex-start" }}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="rgba(188,155,255,0.60)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0, marginTop: 1 }}>
          <circle cx="12" cy="12" r="10" /><line x1="12" y1="16" x2="12" y2="12" /><line x1="12" y1="8" x2="12.01" y2="8" />
        </svg>
        <span style={{ fontSize: 13, color: "#EDECEA", lineHeight: "20px" }}>
          {t("warning")}
        </span>
      </div>

      {isCloud && (
        <div style={{ display: "flex", gap: 16, alignItems: "center" }}>
          <StatusDot label="Workspace" ready={tenantReady} />
          <StatusDot label={t("title")} ready={keysWarmed} />
        </div>
      )}

      {/* Table */}
      <div style={{ background: "rgba(255,255,255,0.06)", backdropFilter: "blur(12px)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 12, overflow: "hidden" }}>
        {/* Header */}
        <div style={{ display: "flex", alignItems: "center", padding: "12px 24px", borderBottom: "1px solid rgba(255,255,255,0.1)", background: "rgba(255,255,255,0.04)" }}>
          <span style={{ width: 200, fontSize: 13, fontWeight: 500, color: "rgba(237,236,234,0.55)" }}>{t("name")}</span>
          <span style={{ width: 170, fontSize: 13, fontWeight: 500, color: "rgba(237,236,234,0.55)" }}>{t("kind")}</span>
          <span style={{ flex: 1, fontSize: 13, fontWeight: 500, color: "rgba(237,236,234,0.55)" }}>{t("key")}</span>
          <span style={{ width: 205, fontSize: 13, fontWeight: 500, color: "rgba(237,236,234,0.55)" }}>{t("createdAt")}</span>
          <span style={{ width: 205, fontSize: 13, fontWeight: 500, color: "rgba(237,236,234,0.55)" }}>{t("lastUsedAt")}</span>
          <span style={{ width: 80 }} />
        </div>

        {/* Rows */}
        {loading && (
          <>
            {Array.from({ length: 4 }).map((_, i) => (
              <div
                key={`skeleton-${i}`}
                style={{ display: "flex", alignItems: "center", padding: "14px 24px", borderBottom: "1px solid rgba(255,255,255,0.07)" }}
              >
                <div style={{ width: 200 }}>
                  <SkeletonBar width={120 + ((i * 23) % 60)} />
                </div>
                <div style={{ flex: 1, display: "flex", alignItems: "center", gap: 6 }}>
                  <SkeletonBar width={180} />
                </div>
                <div style={{ width: 80, display: "flex", justifyContent: "flex-end" }}>
                  <SkeletonBar width={48} />
                </div>
              </div>
            ))}
          </>
        )}
        {!loading && keys.map((k) => (
          <div
            key={k.id}
            className="hover:bg-white/10"
            style={{ display: "flex", alignItems: "center", padding: "14px 24px", borderBottom: "1px solid rgba(255,255,255,0.07)", transition: "background 150ms" }}
          >
            <div style={{ width: 200, display: "flex", flexDirection: "column", gap: 2 }}>
              <span style={{ fontSize: 14, fontWeight: 500, color: "#EDECEA" }}>{k.name || t("unnamed")}</span>
            </div>
            <div style={{ width: 170, display: "flex", flexDirection: "column", gap: 2 }}>
              <span style={{ fontSize: 13, color: "rgba(237,236,234,0.7)" }}>{t(`kinds.${k.kind}`)}</span>
              {k.agentName && <span style={{ fontSize: 12, color: "rgba(237,236,234,0.55)", wordBreak: "break-all" }}>{k.agentName}</span>}
            </div>
            <span className="cs-mask" data-cs-mask="true" style={{ flex: 1, fontSize: 13, color: "rgba(237,236,234,0.7)", fontFamily: MONO }}>{k.label ?? "****"}</span>
            <span style={{ width: 205, fontSize: 13, color: "rgba(237,236,234,0.55)" }}>{formatDateTime(k.createdAt, locale)}</span>
            <span style={{ width: 205, fontSize: 13, color: "rgba(237,236,234,0.55)" }}>{k.lastUsedAt ? formatDateTime(k.lastUsedAt, locale) : t("neverUsed")}</span>
            <div style={{ width: 80, display: "flex", justifyContent: "flex-end" }}>
              <button
                onClick={() => setKeyToRevoke(k)}
                disabled={!hasAccess}
                className="cursor-pointer hover:underline"
                style={{ background: "none", border: "none", fontSize: 13, color: hasAccess ? "#EF4444" : "rgba(237,236,234,0.35)", fontFamily: "inherit", cursor: hasAccess ? "pointer" : "not-allowed" }}
              >
                {t("revoke")}
              </button>
            </div>
          </div>
        ))}

        {loadError && (
          <p role="alert" style={{ fontSize: 13, color: "#F87171", margin: 0, padding: "24px" }}>{t("loadFailed", { reason: loadError })}</p>
        )}

        {!loading && !loadError && keys.length === 0 && (
          <div style={{ padding: "48px 24px", textAlign: "center", display: "flex", flexDirection: "column", alignItems: "center", gap: 12 }}>
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="rgba(237,236,234,0.35)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4" />
            </svg>
            <span style={{ fontSize: 14, color: "rgba(237,236,234,0.55)" }}>{t("empty")}</span>
            <span style={{ fontSize: 13, color: "rgba(237,236,234,0.35)" }}>{t("emptyNote")}</span>
            <button
              onClick={() => { trackEvent({ pageName: "API Keys", eventName: "api_key_create_clicked" }); setShowCreateModal(true); }}
              disabled={!hasAccess}
              className="cursor-pointer hover:bg-[#5A0ED6]"
              style={{ background: hasAccess ? "#6510F4" : "rgba(255,255,255,0.08)", color: hasAccess ? "#fff" : "rgba(237,236,234,0.35)", border: "none", borderRadius: 8, padding: "8px 20px", fontSize: 13, fontWeight: 500, marginTop: 4, cursor: hasAccess ? "pointer" : "not-allowed" }}
            >
              {t("createFirst")}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

const COPY_FIELD_MAP: Record<string, string> = { url: "api_base_url", tenant: "tenant_id", user: "user_id", header: "auth_header" };

function CopyBtn({ id, text, copiedField, setCopiedField, light }: { id: string; text: string; copiedField: string | null; setCopiedField: (v: string | null) => void; light?: boolean }) {
  const t = useTranslations("apiKeys");
  const isCopied = copiedField === id;
  return (
    <button
      onClick={(e) => { e.stopPropagation(); navigator.clipboard.writeText(text); trackEvent({ pageName: "API Keys", eventName: "api_connection_detail_copied", additionalProperties: { field: COPY_FIELD_MAP[id] || id } }); setCopiedField(id); setTimeout(() => setCopiedField(null), 1500); }}
      className="cursor-pointer hover:opacity-80 rounded p-1 active:scale-90 transition-all"
      style={{ background: "none", border: "none", flexShrink: 0, display: "flex" }}
      title={t("copy")}
    >
      {isCopied ? (
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M3.5 8.5L6.5 11.5L12.5 4.5" stroke="#22C55E" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
      ) : (
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none"><rect x="5" y="5" width="8" height="8" rx="1.5" stroke={light ? "rgba(237,236,234,0.55)" : "rgba(237,236,234,0.35)"} strokeWidth="1.5" /><path d="M11 3H4.5A1.5 1.5 0 003 4.5V11" stroke={light ? "rgba(237,236,234,0.55)" : "rgba(237,236,234,0.35)"} strokeWidth="1.5" strokeLinecap="round" /></svg>
      )}
    </button>
  );
}
