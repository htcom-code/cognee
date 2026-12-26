"use client";

import { useTranslations } from "next-intl";
import { type ReactElement, type RefObject, useEffect, useRef } from "react";
import { fmtCount } from "@/utils/formatCount";

/**
 * Loads the next page when it scrolls into view.
 *
 * The list endpoint is paginated, so a rendered list is one page of a dataset
 * that may hold six figures of documents. Page buttons made every document
 * reachable but put a click between the reader and the next hundred rows;
 * scrolling is how a file list is expected to behave.
 *
 * Loading is still bounded. Rows are real DOM — the whole reason the list is
 * paged is that rendering all of them froze the tab — so appending stops at
 * `maxLoaded` and says so, rather than degrading the page the further someone
 * scrolls.
 *
 * `rootRef` must be given when the list scrolls inside its own element:
 * IntersectionObserver watches the viewport unless told otherwise, and a
 * sentinel inside an inner scroller never intersects it.
 */
export default function ScrollLoader({
  loaded,
  total,
  maxLoaded,
  busy,
  error = false,
  hasMore: moreAvailable,
  autoLoad = true,
  onLoadMore,
  rootRef,
  noun: nounKey = "documents",
  compact,
}: {
  loaded: number;
  total: number | null;
  maxLoaded: number;
  busy?: boolean;
  error?: boolean;
  hasMore?: boolean;
  autoLoad?: boolean;
  onLoadMore: () => void;
  rootRef?: RefObject<HTMLElement | null>;
  noun?: "documents" | "files";
  compact?: boolean;
}): ReactElement | null {
  const t = useTranslations("datasets.paging");
  const noun = t(nounKey);
  const sentinel = useRef<HTMLDivElement | null>(null);

  const atCap = loaded >= maxLoaded;
  const more = (moreAvailable ?? total !== null) && (total === null || loaded < total);
  const hasMore = more && !atCap;

  // Keep callback changes independent of the observer lifecycle.
  const loadMore = useRef(onLoadMore);
  loadMore.current = onLoadMore;

  useEffect(() => {
    if (!hasMore || busy || error || !autoLoad) return;

    const target = sentinel.current;
    if (!target || typeof IntersectionObserver === "undefined") return;

    let active = true;
    const observer = new IntersectionObserver(
      (entries) => {
        if (active && entries.some((entry) => entry.isIntersecting)) {
          active = false;
          observer.disconnect();
          loadMore.current();
        }
      },
      {
        root: rootRef?.current ?? null,
        // Start fetching before the sentinel is actually on screen, so the
        // next rows are usually there by the time the reader reaches them.
        rootMargin: "300px",
      },
    );

    observer.observe(target);
    return () => { active = false; observer.disconnect(); };
  }, [hasMore, busy, error, autoLoad, loaded, rootRef]);

  // Nothing to say when the list already is the dataset.
  if (!more && !error && (total === null || total <= loaded)) return null;

  const fontSize = compact ? 11 : 12;
  const padding = compact ? "10px 16px" : "14px 20px";
  const muted = "rgba(237,236,234,0.4)";

  return (
    <div
      ref={sentinel}
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: 6,
        padding,
        fontSize,
        color: muted,
        borderTop: "1px solid rgba(255,255,255,0.07)",
      }}
    >
      {busy && hasMore ? (
        <span>{t("loadingMore")}</span>
      ) : (
        <span>
          {total === null
            ? t("loaded", { loaded: fmtCount(loaded), noun })
            : t("loadedOf", { loaded: fmtCount(loaded), total: fmtCount(Math.max(total, loaded)), noun })}
        </span>
      )}

      {atCap && more && (total === null || loaded < total) && (
        <span style={{ color: "rgba(237,236,234,0.3)", textAlign: "center" }}>
          {t("limited", { max: fmtCount(maxLoaded), noun })}
        </span>
      )}

      {error && <span role="alert">{t("failed", { noun })}</span>}

      {/* Scrolling is the normal path; the button is the fallback for anyone
          whose browser has no IntersectionObserver, and for keyboard users. */}
      {(hasMore || error) && !busy && (
        <button
          onClick={() => loadMore.current()}
          className="cursor-pointer hover:bg-white/10"
          style={{
            background: "rgba(255,255,255,0.06)",
            border: "1px solid rgba(255,255,255,0.12)",
            borderRadius: 6,
            padding: compact ? "2px 10px" : "4px 12px",
            fontSize,
            fontWeight: 500,
            color: "rgba(237,236,234,0.7)",
            cursor: "pointer",
          }}
        >
          {error ? t("retry") : t("more")}
        </button>
      )}
    </div>
  );
}
