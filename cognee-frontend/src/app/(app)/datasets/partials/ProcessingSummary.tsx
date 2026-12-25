"use client";

import { useTranslations } from "next-intl";
import type { DatasetProcessing } from "@/modules/datasets/useDatasetProcessing";
import { fmtCount } from "@/utils/formatCount";
import { errorText } from "@/i18n/errorText";

export default function ProcessingSummary({ data, failed, failureCause, running, error, onRefresh }: {
  data?: DatasetProcessing;
  failed: boolean;
  // The server's reason for the failed run, when it recorded one.
  failureCause?: string | null;
  running: boolean;
  error: boolean;
  onRefresh: () => void;
}) {
  const t = useTranslations("datasets.progress");
  const tDatasets = useTranslations("datasets");
  const tErr = useTranslations("errors");
  const percent = data?.total ? Math.round(data.completed / data.total * 100) : 0;
  return (
    <section aria-label={t("label")} style={{ padding: "14px 16px", borderBottom: "1px solid rgba(255,255,255,0.1)", background: "rgba(255,255,255,0.03)", flexShrink: 0 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12, justifyContent: "space-between" }}>
        <strong style={{ fontSize: 13, color: "#EDECEA" }}>
          {data ? t("ready", { completed: fmtCount(data.completed), total: fmtCount(data.total) }) : error ? t("unavailable") : t("loading")}
        </strong>
        <button type="button" onClick={onRefresh} title={t("refresh")} style={{ background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 6, padding: "3px 10px", fontSize: 11, color: "#EDECEA", cursor: "pointer" }}>{tDatasets("refresh")}</button>
      </div>
      {data && <>
        <div role="progressbar" aria-label={t("itemsReady")} aria-valuenow={data.completed} aria-valuemin={0} aria-valuemax={data.total || 1} style={{ height: 5, borderRadius: 4, overflow: "hidden", background: "rgba(255,255,255,0.1)", margin: "10px 0" }}>
          <div style={{ height: "100%", width: `${percent}%`, background: "#BC9BFF", transition: "width 250ms" }} />
        </div>
        <div style={{ fontSize: 12, color: "rgba(237,236,234,0.7)" }}>
          {t("remaining", { count: fmtCount(data.pending) })}
          {` · ${t(running ? "running" : failed ? "failed" : data.pending > 0 ? "notReady" : data.total > 0 ? "done" : "none")}`}
        </div>
      </>}
      {failed && !running && failureCause && (
        <p role="alert" style={{ fontSize: 12, color: "#FCA5A5", margin: "8px 0 0", overflowWrap: "anywhere" }}>{errorText(failureCause, tErr)}</p>
      )}
      <p style={{ fontSize: 11, color: error ? "#FBBF24" : "rgba(237,236,234,0.5)", margin: "6px 0 0" }}>
        {error ? t("refreshFailed") : t("note")}
      </p>
    </section>
  );
}
