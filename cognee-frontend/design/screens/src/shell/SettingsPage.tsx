import { useTranslations } from "use-intl";
import { useApp } from "./context";

/** The way to the pages of the settings. `builds`: whether the person adds to datasets anywhere. */
export function SettingsPage({ administers, builds = true, teams = false }: { administers: boolean; builds?: boolean; /** The way to the teams of the person. */ teams?: boolean }) {
  const t = useTranslations("settings");
  const { Link } = useApp();
  const pages = [{ id: "profile" as const, href: "/settings/profile" }, ...(teams ? [{ id: "teams" as const, href: "/settings/teams" }] : []), ...(builds ? [{ id: "methods" as const, href: "/settings/methods" }] : []), { id: "extraction" as const, href: "/settings/extraction" }, ...(administers ? [{ id: "accounts" as const, href: "/settings/accounts" }, { id: "login" as const, href: "/settings/login" }, { id: "sources" as const, href: "/settings/sources" }, { id: "mail" as const, href: "/settings/mail" }, { id: "notify" as const, href: "/settings/notifications" }, { id: "contact" as const, href: "/settings/contact" }, { id: "records" as const, href: "/settings/records" }, { id: "backup" as const, href: "/settings/backup" }] : [])];
  return (
    <div className="mx-auto grid max-w-2xl gap-5">
      <h1 className="text-title">{t("title")}</h1>
      <ul aria-label={t("title")} className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">{pages.map(({ id, href }) => <li key={id}><Link href={href} className="block px-4 py-3 hover:bg-sunken"><span className="block text-control font-semibold">{t(id)}</span><span className="block text-control text-muted">{t(`${id}Note`)}</span></Link></li>)}</ul>
    </div>
  );
}
