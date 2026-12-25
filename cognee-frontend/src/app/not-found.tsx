import { useTranslations } from "next-intl";
import Link from "next/link";
import type { ReactElement } from "react";

export default function NotFound(): ReactElement {
  const t = useTranslations("notFound");
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", minHeight: "100vh", background: "#000", gap: 12, padding: 32 }}>
      <h1 style={{ fontSize: 24, fontWeight: 600, color: "#EDECEA", margin: 0 }}>{t("title")}</h1>
      <p style={{ fontSize: 14, color: "rgba(237,236,234,0.55)", margin: 0 }}>{t("note")}</p>
      <Link href="/dashboard" style={{ fontSize: 14, color: "#BC9BFF" }}>{t("home")}</Link>
    </div>
  );
}
