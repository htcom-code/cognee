import type { Locale } from "./locale";
import type screens from "@cognee-ui/screens/messages/en.json";
import type en from "./messages/en.json";

// Makes tsc check every message key against the English files: of the page for a broken app, and of the screens.
declare module "next-intl" {
  interface AppConfig {
    Locale: Locale;
    Messages: typeof en & typeof screens;
  }
}
