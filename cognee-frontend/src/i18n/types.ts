import type { useTranslations } from "next-intl";
import type { Locale } from "./locale";
import type en from "./messages/en.json";

// Makes tsc check every message key against the English file.
declare module "next-intl" {
  interface AppConfig {
    Locale: Locale;
    Messages: typeof en;
  }
}

/** What useTranslations(namespace) returns, for functions that are not hooks and get it passed in. */
export type Translator<Namespace extends keyof typeof en> = ReturnType<typeof useTranslations<Namespace>>;
