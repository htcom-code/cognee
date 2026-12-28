import type { Locale } from "./locale";
import type screens from "@cognee-ui/screens/messages/en.json";

// Makes tsc check every message key against the English file.
declare module "use-intl" {
  interface AppConfig {
    Locale: Locale;
    Messages: typeof screens;
  }
}
