"use client";

import { ErrorPage } from "@cognee-ui/screens";
import en from "@cognee-ui/screens/messages/en.json";
import ko from "@cognee-ui/screens/messages/ko.json";
import { useEffect, useSyncExternalStore } from "react";
import { IntlProvider } from "use-intl";
import { chooseLocale, DEFAULT_LOCALE, LOCALE_COOKIE } from "@/i18n/locale";
import { readTheme } from "@/screens/theme";
import "./(screens)/screens.css";

const MESSAGES = { en, ko };

function readLocale() {
  const chosen = document.cookie.split("; ").find((entry) => entry.startsWith(`${LOCALE_COOKIE}=`));
  return chooseLocale(chosen?.slice(LOCALE_COOKIE.length + 1), navigator.languages.join(","));
}

/** Replaces the root layout, and with it the script of the theme and the provider of the texts. */
export default function GlobalError({ reset }: { error: Error; reset: () => void }) {
  const locale = useSyncExternalStore(() => () => {}, readLocale, () => DEFAULT_LOCALE);
  useEffect(() => {
    const theme = readTheme();
    document.documentElement.dataset.theme = theme !== "system" ? theme : matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }, []);
  return (
    <html lang={locale} suppressHydrationWarning>
      <body>
        <IntlProvider locale={locale} messages={MESSAGES[locale]}><ErrorPage onRetry={reset} /></IntlProvider>
      </body>
    </html>
  );
}
