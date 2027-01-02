"use client";

import { Button, Loading, Notice } from "@cognee-ui/core";
import { AccountsFrame, AppProvider, AppShell, contactLink, type AppContext, type GraphLook, type HelpLink, type LinkProps, type Theme } from "@cognee-ui/screens";
import NextLink from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Fragment, useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ComponentProps, type ReactNode } from "react";
import { IntlProvider, useTranslations } from "use-intl";
import { localeCookie, type Locale } from "@/i18n/locale";
import loadPage from "@/utils/loadPage";
import { withBasePath } from "@/utils/withBasePath";
import { Administers, AskTeamsAgain, ShowContact } from "./administers";
import { readGraphLook, saveGraphLook } from "./graphLook";
import { placeInOtherTeam } from "./places";
import { ask, problemOf } from "./servers/ask";
import { contactServer } from "./servers/contact";
import { canKeep, dropAllOf } from "./servers/kept-files";
import { toNamedTeam, type NamedTeamBody } from "./servers/named-team";
import { newsServer } from "./servers/news";
import { afterSignIn } from "./servers/sign-in";
import { startServer, type AccountBody } from "./servers/start";
import { readTheme, saveTheme } from "./theme";

type Messages = ComponentProps<typeof IntlProvider>["messages"];
interface Start { account: AccountBody; teams: AppContext["teams"] }

const Link = (props: LinkProps) => <NextLink {...props} />;

/** Everything around the screens: the texts, the signed-in account, its teams, the theme and the address. */
export default function ScreensApp({ locale, messages, children }: { locale: Locale; messages: Messages; children: ReactNode }) {
  const Around = SIGNED_OUT.includes(usePathname().split("/")[1]) ? SignedOut : SignedIn;
  return (
    <IntlProvider locale={locale} messages={messages} timeZone={Intl.DateTimeFormat().resolvedOptions().timeZone}>
      <Around locale={locale}>{children}</Around>
    </IntlProvider>
  );
}

/** The pages before somebody is in, and on the way out. They ask nothing about an account. */
const SIGNED_OUT = ["sign-in", "sign-up", "confirm", "forgot", "reset", "sign-out"];

const never = () => () => {};

function SignedOut({ locale, children }: { locale: Locale; children: ReactNode }) {
  // The theme and the reason in the address are known in the browser only.
  const inBrowser = useSyncExternalStore(never, () => true, () => false);
  return inBrowser && <SignedOutScreens locale={locale}>{children}</SignedOutScreens>;
}

function SignedOutScreens({ locale, children }: { locale: Locale; children: ReactNode }) {
  const router = useRouter();
  const shared = useShared(locale);
  const app: AppContext = {
    ...shared,
    go: (to) => {
      if (to !== HOME) return router.push(to);
      // Signed in. Everything starts anew, or goes on at the tool that sent the browser here.
      const tool = afterSignIn();
      if (tool) window.location.assign(tool);
      else loadPage(to);
    },
    account: { email: "" }, teams: [], teamId: null, selectTeam: () => {}, signOut: () => {},
  };
  return <AppProvider value={app}>{children}</AppProvider>;
}

/** What the screens get whether somebody is signed in or not. */
function useShared(locale: Locale) {
  const router = useRouter();
  const path = usePathname();
  const [theme, setTheme] = useState<Theme>(readTheme);
  const [graphLook, setGraphLook] = useState<GraphLook>(readGraphLook);
  return useMemo(() => ({
    Link,
    path,
    theme,
    setTheme: (next: Theme) => { saveTheme(next); setTheme(next); },
    graphLook,
    setGraphLook: (next: GraphLook) => { saveGraphLook(next); setGraphLook(next); },
    language: locale,
    setLanguage: (next: Locale) => { document.cookie = localeCookie(next); router.refresh(); },
  }), [graphLook, locale, path, router, theme]);
}

const HOME = "/home";
/** The page for somebody the server has nothing for yet. It has no menu, because nothing in it would open. */
const START = "/welcome";
/** An administrator opens these without a team too: on a new server there is none yet. */
const OF_THE_SERVER = ["/settings/accounts", "/settings/backup", "/settings/contact", "/settings/login", "/settings/mail", "/settings/notifications", "/settings/records", "/settings/sources", "/connections"];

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
    const teams = approved ? await ask<NamedTeamBody[]>("GET", "/v1/permissions/tenants/me") : { ok: true as const, body: [] };
    if (!teams.ok) return setProblem(problemOf(teams.status, {}));
    // Who left the team they worked in and is in one other works there, without choosing it.
    if (approved && isOutside(account.body) && teams.body.length === 1) {
      const chosen = await ask("POST", "/v1/permissions/tenants/select", { tenantId: teams.body[0].id });
      return chosen.ok ? load() : setProblem(problemOf(chosen.status, {}));
    }
    setStart({ account: account.body, teams: teams.body.map(toNamedTeam) });
    if (!mayStay(account.body, place)) router.replace(START);
  }, [router, place]);
  // Asked again on the way in from the start page, where the account has changed meanwhile.
  useEffect(() => void load(), [load]);

  if (problem) {
    return <main className="mx-auto max-w-xl p-6"><Notice tone="danger" action={<Button onClick={() => void load()}>{t("retry")}</Button>}>{tLoad(problem)}</Notice></main>;
  }
  if (!start || !mayStay(start.account, place)) return <main className="p-6"><Loading>{t("loading")}</Loading></main>;
  return <AskTeamsAgain.Provider value={load}><Screens start={start} locale={locale}>{children}</Screens></AskTeamsAgain.Provider>;
}

const Inside = ({ children }: { children: ReactNode }) => <AppShell moreTeams>{children}</AppShell>;

const FRAMES = { start: Fragment, server: AccountsFrame, connect: Fragment, inside: Inside } satisfies Record<Place, unknown>;

const DOCS: HelpLink = { kind: "docs", href: "https://docs.cognee.ai" };

function Screens({ start: { account, teams }, locale, children }: { start: Start; locale: Locale; children: ReactNode }) {
  const router = useRouter();
  const shared = useShared(locale);
  const { path } = shared;
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => void ask<{ version: string }>("GET", "/health").then((answer) => answer.ok && setVersion(answer.body.version)), []);

  // Null when nobody is set; undefined as long as the server has not said.
  const [contact, setContact] = useState<string | null>();
  // The backend tells it to approved accounts only.
  const approved = account.status === "approved";
  useEffect(() => {
    if (approved) void contactServer.load().then((answer) => answer.ok && setContact(answer.value.address));
  }, [approved]);

  const app = useMemo<AppContext>(() => ({
    ...shared,
    go: (to, how) => how === "replace" ? router.replace(to) : router.push(to),
    account: { email: account.email },
    teams,
    teamId: account.team_id,
    selectTeam: (teamId) => void ask("POST", "/v1/permissions/tenants/select", { tenantId: teamId })
      .then(() => loadPage(placeInOtherTeam(path))),
    signOut: () => {
      // Documents that were not sent must not stay in the browser of a shared computer.
      const dropped = canKeep() ? dropAllOf(account.email).catch(() => {}) : Promise.resolve();
      void dropped.then(() => window.location.assign(withBasePath("/sign-out")));
    },
    help: {
      links: [DOCS, ...contactLink(contact ?? null)],
      noContact: contact === null ? (account.is_administrator ? "toSet" : "toWaitFor") : undefined,
      version,
      news: newsServer,
      steps: startServer,
    },
  }), [account, contact, teams, path, router, shared, version]);

  const Frame = FRAMES[placeOf(path)];
  return (
    <AppProvider value={app}>
      <Administers value={account.is_administrator}><ShowContact value={setContact}><Frame>{children}</Frame></ShowContact></Administers>
    </AppProvider>
  );
}
