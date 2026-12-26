import { useTranslations } from "use-intl";
import { useApp } from "./context";

/** The way to the pages of the settings. */
export function SettingsPage({ administers }: { administers: boolean }) {
  const t = useTranslations("settings");
  const { Link } = useApp();
  const pages = [{ id: "profile" as const, href: "/settings/profile" }, ...(administers ? [{ id: "accounts" as const, href: "/settings/accounts" }, { id: "login" as const, href: "/settings/login" }, { id: "mail" as const, href: "/settings/mail" }, { id: "notify" as const, href: "/settings/notifications" }, { id: "records" as const, href: "/settings/records" }] : [])];
  return (
    <div className="mx-auto grid max-w-2xl gap-5">
      <h1 className="text-title">{t("title")}</h1>
      <ul aria-label={t("title")} className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">{pages.map(({ id, href }) => <li key={id}><Link href={href} className="block px-4 py-3 hover:bg-sunken"><span className="block text-control font-semibold">{t(id)}</span><span className="block text-control text-muted">{t(`${id}Note`)}</span></Link></li>)}</ul>
    </div>
  );
}
