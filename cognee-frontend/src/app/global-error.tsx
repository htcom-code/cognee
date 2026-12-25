"use client";

import { useSyncExternalStore } from "react";
import { createTranslator } from "next-intl";
import { chooseLocale, DEFAULT_LOCALE, LOCALE_COOKIE } from "@/i18n/locale";
import en from "@/i18n/messages/en.json";
import ko from "@/i18n/messages/ko.json";

const MESSAGES = { en, ko };

function readLocale() {
  const chosen = document.cookie.split("; ").find((entry) => entry.startsWith(`${LOCALE_COOKIE}=`));
  return chooseLocale(chosen?.slice(LOCALE_COOKIE.length + 1), navigator.languages.join(","));
}

// This page replaces the root layout, and with it the provider useTranslations
// needs, so it reads the language and the texts itself.
export default function GlobalError({ reset }: { error: Error; reset: () => void }) {
  const locale = useSyncExternalStore(() => () => {}, readLocale, () => DEFAULT_LOCALE);
  const t = createTranslator({ locale, messages: MESSAGES[locale], namespace: "errors" });
  return (
    <html lang={locale}>
      <body style={{ margin: 0, background: "#111111" }}>
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", minHeight: "100vh", fontFamily: '"Inter", system-ui, sans-serif', gap: 16, padding: 32 }}>
          <h1 style={{ fontSize: 24, fontWeight: 600, color: "#EDECEA", margin: 0 }}>{t("title")}</h1>
          <p style={{ fontSize: 14, color: "rgba(237,236,234,0.55)", margin: 0 }}>{t("unexpected")}</p>
          <button
            onClick={reset}
            style={{ background: "#6510F4", color: "#fff", border: "none", borderRadius: 8, padding: "8px 20px", fontSize: 14, fontWeight: 500, cursor: "pointer", marginTop: 8 }}
          >
            {t("tryAgain")}
          </button>
        </div>
      </body>
    </html>
  );
}
