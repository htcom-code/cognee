import { useTranslations } from "use-intl";
import type { SettingChange } from "./types";

/** The ways to sign in, by the name the server gives them. */
const PROVIDERS: Record<string, string> = { google: "Google", github: "GitHub" };
export const providerName = (key: string) => Object.hasOwn(PROVIDERS, key) ? PROVIDERS[key] : key;

/** Says what is different in a setting. A name or value that is not known here is shown as the server sent it. */
export function useChange() {
  const t = useTranslations("records"), login = useTranslations("login"), mail = useTranslations("mail"), notify = useTranslations("notify"), level = useTranslations("team.levels");
  const nameOf = (name: string) => {
    const own = `settings.${name}` as "settings.host";
    if (t.has(own)) return t(own);
    const [head, field] = name.split("."), signIn = `settings.signIn.${field}` as "settings.signIn.on", told = `settings.notify.${field}` as "settings.notify.mail", event = `events.${head}` as "events.signUp";
    if (Object.hasOwn(PROVIDERS, head) && t.has(signIn)) return t(signIn, { name: providerName(head) });
    if (field && notify.has(event) && t.has(told)) return t(told, { event: notify(event) });
    return name;
  };
  const valueOf = (name: string, value: string | null) => {
    // Without a number these have no limit, and that is not nothing.
    if (name === "log" || name === "calls") return !value ? t("keep.always") : value === "0" ? t("keep.never") : t("keep.days", { count: Number(value) });
    if (!value) return name === "allowed.addresses" ? login("everybodyShort") : name === "analysis" || name === "answers" ? t("settings.serverModel") : t("settings.nothing");
    if (value === "on" || value === "off") return login(value);
    if (name === "security" && mail.has(`securities.${value}` as "securities.tls")) return mail(`securities.${value}` as "securities.tls");
    if (name === "default_scope" && level.has(value as "read")) return level(value as "read");
    return value;
  };
  return ({ name, before, after }: SettingChange) => {
    const was = valueOf(name, before), is = valueOf(name, after);
    // What was not set before has nothing to compare with.
    return before === null && was === t("settings.nothing") ? t("settings.set", { name: nameOf(name), after: is }) : t("settings.changed", { name: nameOf(name), before: was, after: is });
  };
}
