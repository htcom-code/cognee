import { createTranslator } from "use-intl/core";
import type { Translator } from "./types";
import en from "./messages/en.json";

const translators = new Map<string, unknown>();

/** The English texts of a namespace, for tests. The same function every time, as useTranslations gives. */
export function englishTranslator<Namespace extends keyof typeof en>(namespace: Namespace): Translator<Namespace> {
  if (!translators.has(namespace)) {
    translators.set(namespace, createTranslator({ locale: "en", messages: en, namespace }));
  }
  return translators.get(namespace) as Translator<Namespace>;
}
