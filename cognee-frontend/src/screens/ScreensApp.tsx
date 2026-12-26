"use client";

import { Button, Loading, Notice } from "@cognee-ui/core";
import { AccountsFrame, AppProvider, AppShell, type AppContext, type LinkProps, type Theme } from "@cognee-ui/screens";
import NextLink from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Fragment, useCallback, useEffect, useMemo, useState, type ComponentProps, type ReactNode } from "react";
import { IntlProvider, useTranslations } from "use-intl";
import { localeCookie, type Locale } from "@/i18n/locale";
import loadPage from "@/utils/loadPage";
import { withBasePath } from "@/utils/withBasePath";
import { ask, problemOf } from "./servers/ask";
import type { AccountBody } from "./servers/start";
import { readTheme, saveTheme } from "./theme";

type Messages = ComponentProps<typeof IntlProvider>["messages"];
interface Start { account: AccountBody; teams: { id: string; name: string }[] }

const Link = (props: LinkProps) => <NextLink {...props} />;

/** Everything around the screens: the texts, the signed-in account, its teams, the theme and the address. */
export default function ScreensApp({ locale, messages, children }: { locale: Locale; messages: Messages; children: ReactNode }) {
  return (
    <IntlProvider locale={locale} messages={messages} timeZone={Intl.DateTimeFormat().resolvedOptions().timeZone}>
      <SignedIn locale={locale}>{children}</SignedIn>
    </IntlProvider>
  );
}

/** The page for somebody the server has nothing for yet. It has no menu, because nothing in it would open. */
const START = "/welcome";
/** An administrator opens these without a team too: on a new server there is none yet. */
const OF_THE_SERVER = ["/settings/accounts", "/settings/mail", "/settings/notifications", "/connections"];

/** A tool sent the browser here. The page says itself when there is no team to let it into. */
const CONNECT = "/connect";

type Place = "start" | "server" | "connect" | "inside";

function placeOf(path: string): Place {
  if (path === START) return "start";
  if (path === CONNECT) return "connect";
  return OF_THE_SERVER.some((one) => path === one || path.startsWith(`${one}/`)) ? "server" : "inside";
}

/** Whether somebody cannot go in: the account is not approved, or is in no team. */
const isOutside = ({ status, team_id }: AccountBody) => status !== "approved" || team_id === null;

function mayStay(account: AccountBody, place: Place): boolean {
  if (place === "start" || !isOutside(account)) return true;
  return account.status === "approved" && (place === "connect" || (place === "server" && account.is_administrator));
}

function SignedIn({ locale, children }: { locale: Locale; children: ReactNode }) {
  const t = useTranslations("team");
  const tLoad = useTranslations("loadProblems");
  const router = useRouter();
  const place = placeOf(usePathname());
  const [start, setStart] = useState<Start | null>(null);
  const [problem, setProblem] = useState<"offline" | "unknown" | null>(null);

  const load = useCallback(async (): Promise<void> => {
    setProblem(null);
    const account = await ask<AccountBody>("GET", "/v1/account");
    if (!account.ok) return setProblem(problemOf(account.status, {}));
    const approved = account.body.status === "approved";
    const teams = approved ? await ask<Start["teams"]>("GET", "/v1/permissions/tenants/me") : { ok: true as const, body: [] };
    if (!teams.ok) return setProblem(problemOf(teams.status, {}));
    // Who left the team they worked in and is in one other works there, without choosing it.
    if (approved && isOutside(account.body) && teams.body.length === 1) {
      const chosen = await ask("POST", "/v1/permissions/tenants/select", { tenantId: teams.body[0].id });
      return chosen.ok ? load() : setProblem(problemOf(chosen.status, {}));
    }
    setStart({ account: account.body, teams: teams.body.map(({ id, name }) => ({ id, name })) });
    if (!mayStay(account.body, place)) router.replace(START);
  }, [router, place]);
  // Asked again on the way in from the start page, where the account has changed meanwhile.
  useEffect(() => void load(), [load]);

  if (problem) {
    return <main className="mx-auto max-w-xl p-6"><Notice tone="danger" action={<Button onClick={() => void load()}>{t("retry")}</Button>}>{tLoad(problem)}</Notice></main>;
  }
  if (!start || !mayStay(start.account, place)) return <main className="p-6"><Loading>{t("loading")}</Loading></main>;
  return <Screens start={start} locale={locale}>{children}</Screens>;
}

const FRAMES = { start: Fragment, server: AccountsFrame, connect: Fragment, inside: AppShell } satisfies Record<Place, unknown>;

function Screens({ start: { account, teams }, locale, children }: { start: Start; locale: Locale; children: ReactNode }) {
  const router = useRouter();
  const path = usePathname();
  const [theme, setTheme] = useState<Theme>(readTheme);

  const app = useMemo<AppContext>(() => ({
    Link,
    path,
    go: (to) => router.push(to),
    theme,
    setTheme: (next) => { saveTheme(next); setTheme(next); },
    language: locale,
    setLanguage: (next) => { document.cookie = localeCookie(next); router.refresh(); },
    account: { email: account.email },
    teams,
    teamId: account.team_id,
    // Everything on the screen belongs to the team one works in, so another one starts over.
    selectTeam: (teamId) => void ask("POST", "/v1/permissions/tenants/select", { tenantId: teamId }).then(() => loadPage(`/${path.split("/")[1]}`)),
    signOut: () => window.location.assign(withBasePath("/local-signout")),
  }), [account, teams, locale, path, router, theme]);

  const Frame = FRAMES[placeOf(path)];
  return <AppProvider value={app}><Frame>{children}</Frame></AppProvider>;
}
