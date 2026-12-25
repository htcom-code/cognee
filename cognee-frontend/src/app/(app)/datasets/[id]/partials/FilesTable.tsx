"use client";

import { useLocale, useTranslations } from "next-intl";
import type { ReactElement } from "react";
import FileIcon, { getExtMeta, REPOSITORY_META } from "@/ui/elements/FileIcon";
import SkeletonBar from "@/ui/elements/SkeletonBar";
import TrashIcon from "@/ui/elements/TrashIcon";
import { formatDate, formatFileSize } from "@/utils/fileFormat";
import { fmtCount } from "@/utils/formatCount";
import { clipTitle, connectorRepository, needsContentRead, textBlobLabel, type TextBlobDescription } from "@/modules/datasets/describeTextBlob";
import { capRows, MAX_RENDERED_ROWS } from "@/modules/datasets/maxRenderedRows";
import ProcessingBadge from "../../partials/ProcessingBadge";

export interface FileRow {
  /** Stored processing outcome; undefined while it is not known. */
  completed?: boolean;
  id: string;
  name: string;
  /** What the pod stored the row under at ingest; names a synced repository. */
  label?: string;
  extension?: string;
  size?: number;
  createdAt?: string;
}

const MEMORY_META = { fill: "rgba(188,155,255,0.20)", stroke: "#BC9BFF", text: "#BC9BFF", label: "MEM" };
// Neither MEM nor TXT: what a hashed blob is has not been read yet, and
// painting either one now means repainting it a moment later as the other
// (review-reported). The badge commits to nothing until the content answers.
const PENDING_META = { fill: "rgba(255,255,255,0.06)", stroke: "rgba(237,236,234,0.30)", text: "rgba(237,236,234,0.30)", label: "" };

function getTypeName(name: string, ext: string | undefined, text: string): string {
  const e = (ext || name.split(".").pop() || "").toLowerCase();
  const names: Record<string, string> = { pdf: "PDF", docx: "DOCX", doc: "DOC", md: "Markdown", txt: text, csv: "CSV", json: "JSON" };
  return names[e] || e.toUpperCase();
}

export default function FilesTable({
  files,
  blobDescriptions,
  search,
  loadError,
  onDelete,
  onUploadClick,
  onRetry,
  deletingId,
}: {
  files: FileRow[];
  /** What each hashed text blob turned out to be; absent until its content has been read. */
  blobDescriptions: Record<string, TextBlobDescription | null>;
  search: string;
  loadError: boolean;
  onDelete: (id: string) => void;
  onUploadClick: () => void;
  onRetry: () => void;
  deletingId?: string | null;
}): ReactElement {
  const t = useTranslations("dataset.files");
  const tDataset = useTranslations("dataset");
  const locale = useLocale();
  if (loadError && files.length === 0) {
    return (
      <div style={{ flex: 1, background: "rgba(255,255,255,0.06)", backdropFilter: "blur(12px)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 12, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 12, padding: 48 }}>
        <span style={{ fontSize: 15, color: "#F87171" }}>{t("loadFailed")}</span>
        <span style={{ fontSize: 13, color: "rgba(237,236,234,0.35)", textAlign: "center", maxWidth: 300 }}>{t("loadFailedNote")}</span>
        <button onClick={onRetry} className="cursor-pointer hover:bg-white/10" style={{ background: "rgba(255,255,255,0.06)", color: "#EDECEA", border: "1px solid rgba(255,255,255,0.15)", borderRadius: 8, padding: "8px 16px", fontSize: 13, fontWeight: 500 }}>{t("retry")}</button>
      </div>
    );
  }

  if (files.length === 0) {
    return (
      <div style={{ flex: 1, background: "rgba(255,255,255,0.06)", backdropFilter: "blur(12px)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 12, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 12, padding: 48 }}>
        <span style={{ fontSize: 15, color: "rgba(237,236,234,0.35)" }}>{search ? t("noMatch") : t("none")}</span>
        <button onClick={onUploadClick} className="cursor-pointer hover:bg-[#5A0ED6]" style={{ background: "#6510F4", color: "#fff", border: "none", borderRadius: 8, padding: "8px 16px", fontSize: 13, fontWeight: 500 }}>{tDataset("uploadFiles")}</button>
      </div>
    );
  }

  // The paging hook owns the live cap; this protects independent consumers.
  const { visible, hidden } = capRows(files);

  return (
    <div style={{ background: "rgba(255,255,255,0.06)", backdropFilter: "blur(12px)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 12, overflow: "hidden" }}>
      <div style={{ display: "flex", alignItems: "center", background: "rgba(255,255,255,0.04)", borderBottom: "1px solid rgba(255,255,255,0.1)", padding: "12px 20px" }}>
        <span style={{ flex: 1, fontSize: 12, fontWeight: 700, color: "rgba(237,236,234,0.55)" }}>{t("name")}</span>
        <span style={{ width: 85, fontSize: 12, fontWeight: 700, color: "rgba(237,236,234,0.55)", flexShrink: 0 }}>{t("processing")}</span>
        <span style={{ width: 100, fontSize: 12, fontWeight: 700, color: "rgba(237,236,234,0.55)", flexShrink: 0 }}>{t("type")}</span>
        <span style={{ width: 80, fontSize: 12, fontWeight: 700, color: "rgba(237,236,234,0.55)", flexShrink: 0 }}>{t("size")}</span>
        <span style={{ width: 170, fontSize: 12, fontWeight: 700, color: "rgba(237,236,234,0.55)", flexShrink: 0 }}>{t("added")}</span>
        <span style={{ width: 40, flexShrink: 0 }} />
      </div>
      {visible.map((file, i) => {
        const repository = connectorRepository(file);
        const isBlob = needsContentRead(file);
        const description = blobDescriptions[file.id];
        // Three states, not two: a blob whose content has not come back yet is
        // not "not a memory", and rendering it as text is the same unproven
        // claim this stopped making in the other direction.
        const pending = isBlob && description === undefined;
        // Only a blob that proved it carries a session is a memory. The rest
        // came in as text from somewhere this app cannot name — connector
        // content lands here too — so it is typed as the text it is.
        const isMemory = isBlob && description?.kind === "memory";
        const meta = repository ? REPOSITORY_META : pending ? PENDING_META : isMemory ? MEMORY_META : getExtMeta(file.name, file.extension);
        const typeName = repository ? t("repository") : isMemory ? t("memory") : getTypeName(file.name, file.extension, t("text"));
        // A hash is not a name: a synced repository says what it is on its
        // label, any other blob says it in its content.
        const displayName = repository ? clipTitle(repository) : (isBlob ? textBlobLabel(description, tDataset) : decodeURIComponent(file.name));
        return (
          <div
            key={file.id}
            className="hover:bg-white/10"
            style={{ display: "flex", alignItems: "center", padding: "14px 20px", borderBottom: i < visible.length - 1 ? "1px solid rgba(255,255,255,0.07)" : "none", transition: "background 150ms" }}
          >
            <div style={{ flex: 1, display: "flex", alignItems: "center", gap: 10 }}>
              <FileIcon fill={meta.fill} stroke={meta.stroke} text={meta.text} label={meta.label} />
              {pending ? (
                <SkeletonBar width={180} height={12} />
              ) : (
                <span title={repository ?? undefined} style={{ fontSize: 13, fontWeight: 500, color: "#EDECEA" }}>{displayName}</span>
              )}
            </div>
            <span style={{ width: 85, flexShrink: 0 }}><ProcessingBadge completed={file.completed} /></span>
            <span style={{ width: 100, fontSize: 13, color: "rgba(237,236,234,0.55)", flexShrink: 0 }}>
              {pending ? <SkeletonBar width={52} height={12} /> : typeName}
            </span>
            <span style={{ width: 80, fontSize: 13, color: "rgba(237,236,234,0.55)", flexShrink: 0 }}>{formatFileSize(file.size)}</span>
            <span style={{ width: 170, fontSize: 13, color: "rgba(237,236,234,0.35)", flexShrink: 0 }}>{formatDate(file.createdAt, true, locale)}</span>
            <div style={{ width: 40, display: "flex", justifyContent: "flex-end", flexShrink: 0 }}>
              <button
                onClick={() => onDelete(file.id)}
                disabled={deletingId === file.id}
                className="cursor-pointer hover:opacity-100 rounded p-1"
                style={{ background: "none", border: "none", opacity: deletingId === file.id ? 0.3 : 0.5, transition: "opacity 150ms", cursor: deletingId === file.id ? "default" : "pointer" }}
                onMouseEnter={(e) => { if (deletingId !== file.id) e.currentTarget.style.opacity = "1"; }}
                onMouseLeave={(e) => { if (deletingId !== file.id) e.currentTarget.style.opacity = "0.5"; }}
                title={tDataset("deleteFile")}
              >
                <TrashIcon />
              </button>
            </div>
          </div>
        );
      })}
      {hidden > 0 && (
        <div style={{ padding: "12px 20px", fontSize: 12, color: "rgba(237,236,234,0.35)", textAlign: "center", borderTop: "1px solid rgba(255,255,255,0.07)" }}>
          {t("showing", { shown: fmtCount(MAX_RENDERED_ROWS), total: fmtCount(files.length) })}
        </div>
      )}
    </div>
  );
}
