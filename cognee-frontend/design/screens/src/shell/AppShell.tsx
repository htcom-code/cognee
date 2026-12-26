import { Avatar, Button, cn, Dialog, Select } from "@cognee-ui/core";
import { CloudDownload, Database, History, House, LogOut, Menu, MessagesSquare, Moon, Plug, ScrollText, Search, Settings, Sun, Users, Waypoints } from "lucide-react";
import { useEffect, useState, type ComponentType, type ReactNode } from "react";
import { useTranslations } from "use-intl";
import { useApp } from "./context";
import { HelpMenu } from "./HelpMenu";
import { LANGUAGES, type Help, type Language } from "./types";

const PLACES = [
  { path: "/home", key: "home", Icon: House },
  { path: "/datasets", key: "datasets", Icon: Database },
  { path: "/sources", key: "sources", Icon: CloudDownload },
  { path: "/graph", key: "graph", Icon: Waypoints },
  { path: "/search", key: "search", Icon: Search },
  { path: "/sessions", key: "sessions", Icon: MessagesSquare },
  { path: "/skills", key: "skills", Icon: ScrollText },
  { path: "/connections", key: "connections", Icon: Plug },
  { path: "/activity", key: "activity", Icon: History },
  { path: "/team", key: "team", Icon: Users },
  { path: "/settings", key: "settings", Icon: Settings },
] as const;

/** Stands in the choice of the team for the way to others. */
const MORE = "-";

/** The frame of every page after signing in: menu, team, theme, language, account. */
export function AppShell({ children, HelpButton = HelpMenu, moreTeams = false }: { children: ReactNode; HelpButton?: ComponentType<{ help: Help }>; /** The choice of the team ends with the way to /settings/teams. */ moreTeams?: boolean }) {
  const t = useTranslations("shell");
  const app = useApp();
  const [menuOpen, setMenuOpen] = useState(false);
  const dark = app.theme === "dark" || (app.theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  useEffect(() => setMenuOpen(false), [app.path]);

  return (
    <div className="flex min-h-dvh">
      <a href="#content" className="sr-only z-50 rounded-control bg-primary px-4 py-3 text-control text-on-primary focus:not-sr-only focus:fixed focus:left-3 focus:top-3">{t("skip")}</a>
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col overflow-y-auto bg-nav px-3 py-4 text-on-nav lg:flex">
        <span className="px-3 pb-5 font-heading text-title font-bold">cognee</span>
        <Places />
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center gap-1 border-b border-line bg-background px-3 sm:px-6">
          <Button variant="ghost" size="icon" aria-label={t("openMenu")} className="lg:hidden" onClick={() => setMenuOpen(true)}><Menu aria-hidden className="size-5" /></Button>
          {app.teamId && (
            <Select quiet aria-label={t("chooseTeam")} value={app.teamId} onChange={(id) => (id === MORE ? app.go("/settings/teams") : app.selectTeam(id))} className="min-w-0 shrink font-semibold lg:-ml-3"
              options={[...app.teams.map(({ id, name }) => ({ value: id, label: name })), ...(moreTeams ? [{ value: MORE, label: t("moreTeams"), note: t("moreTeamsNote") }] : [])]} />
          )}
          {!app.teamId && moreTeams && <app.Link href="/settings/teams" className="flex min-h-11 items-center px-3 text-control font-semibold underline underline-offset-4 lg:-ml-3">{t("firstTeam")}</app.Link>}
          <span className="flex-1" />
          <Select quiet aria-label={t("language")} value={app.language} onChange={app.setLanguage}
            options={(Object.keys(LANGUAGES) as Language[]).map((value) => ({ value, label: LANGUAGES[value] }))} className="max-sm:hidden" />
          <Button variant="ghost" size="icon" aria-label={t(dark ? "toLight" : "toDark")} onClick={() => app.setTheme(dark ? "light" : "dark")}>
            {dark ? <Sun aria-hidden className="size-5" /> : <Moon aria-hidden className="size-5" />}
          </Button>
          {app.help && <HelpButton help={app.help} />}
          <app.Link href="/settings" aria-label={t("yourAccount", { email: app.account.email })} className="grid size-11 place-items-center rounded-full">
            <Avatar kind="person" name={app.account.email} />
          </app.Link>
        </header>
        <main id="content" tabIndex={-1} className="flex-1 px-4 py-6 outline-none sm:px-6 lg:px-8">{children}</main>
      </div>
      {menuOpen && (
        <Dialog title={t("menu")} closeLabel={t("closeMenu")} onClose={() => setMenuOpen(false)}
          footer={<>
            <Select aria-label={t("language")} value={app.language} onChange={app.setLanguage} className="mr-auto"
              options={(Object.keys(LANGUAGES) as Language[]).map((value) => ({ value, label: LANGUAGES[value] }))} />
            <Button onClick={app.signOut}><LogOut aria-hidden className="size-4" />{t("signOut")}</Button>
          </>}>
          <div className="rounded-card bg-nav p-2 text-on-nav"><Places /></div>
        </Dialog>
      )}
    </div>
  );
}

function Places() {
  const t = useTranslations("shell");
  const { Link, path } = useApp();
  return (
    <nav aria-label={t("menu")} className="grid gap-0.5">
      {PLACES.map(({ path: href, key, Icon }) => {
        const here = path === href || path.startsWith(`${href}/`);
        return (
          <Link key={key} href={href} aria-current={here ? "page" : undefined}
            className={cn("flex min-h-11 items-center gap-3 rounded-control px-3 text-control xl:min-h-10", here ? "bg-nav-active font-semibold text-on-nav-active" : "text-nav-muted hover:text-on-nav")}>
            <Icon aria-hidden className="size-4.5" />{t(`places.${key}`)}
          </Link>
        );
      })}
    </nav>
  );
}
