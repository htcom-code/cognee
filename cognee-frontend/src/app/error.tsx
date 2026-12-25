"use client";

import { useTranslations } from "next-intl";

export default function GlobalError({ reset }: { error: Error; reset: () => void }) {
  const tErr = useTranslations("errors");
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", minHeight: "100vh", background: "#111111", fontFamily: '"Inter", system-ui, sans-serif', gap: 16, padding: 32 }}>
      <h1 style={{ fontSize: 24, fontWeight: 600, color: "#EDECEA", margin: 0 }}>{tErr("title")}</h1>
      <p style={{ fontSize: 14, color: "rgba(237,236,234,0.55)", margin: 0 }}>{tErr("unexpected")}</p>
      <button
        onClick={reset}
        style={{ background: "#6510F4", color: "#fff", border: "none", borderRadius: 8, padding: "8px 20px", fontSize: 14, fontWeight: 500, cursor: "pointer", marginTop: 8 }}
      >
        {tErr("tryAgain")}
      </button>
    </div>
  );
}
