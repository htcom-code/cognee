"use client";

import { Button, Loading, Notice } from "@cognee-ui/core";
import { AppProvider, AppShell, type AppContext, type LinkProps, type Theme } from "@cognee-ui/screens";
import NextLink from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, type ComponentProps, type ReactNode } from "react";
import { IntlProvider, useTranslations } from "use-intl";
import { localeCookie, type Locale } from "@/i18n/locale";
import { isShutOut, toAccount, type Account } from "@/modules/accounts/accounts";
import type { JsonRecord } from "@/modules/permissions/parseResponse";
import loadPage from "@/utils/loadPage";
import { withBasePath } from "@/utils/withBasePath";
import { ask, problemOf } from "./servers/ask";
import { readTheme, saveTheme } from "./theme";

type Messages = ComponentProps<typeof IntlProvider>["messages"];
interface Start { account: Account; teams: { id: string; name: string }[] }

const Link = (props: LinkProps) => <NextLink {...props} />;

/** Everything around the screens: the texts, the signed-in account, its teams, the theme and the address. */
export default function ScreensApp({ locale, messages, children }: { locale: Locale; messages: Messages; children: ReactNode }) {
  return (
    <IntlProvider locale={locale} messages={messages} timeZone={Intl.DateTimeFormat().resolvedOptions().timeZone}>
      <SignedIn locale={locale}>{children}</SignedIn>
    </IntlProvider>
  );
}

function SignedIn({ locale, children }: { locale: Locale; children: ReactNode }) {
  const t = useTranslations("team");
  const tLoad = useTranslations("loadProblems");
  const [start, setStart] = useState<Start | null>(null);
  const [problem, setProblem] = useState<"offline" | "unknown" | null>(null);

  const load = useCallback(async (): Promise<void> => {
    setProblem(null);
    const [account, teams] = await Promise.all([ask<JsonRecord>("GET", "/v1/account"), ask<Start["teams"]>("GET", "/v1/permissions/tenants/me")]);
    if (!account.ok) return setProblem(problemOf(account.status, {}));
    const signedIn = toAccount(account.body);
    // The page for an account that waits is not one of these screens yet.
    if (!teams.ok) return setProblem(problemOf(teams.status, {}));
    // Who left the team they worked in and is in one other works there, without choosing it.
    if (isShutOut(signedIn) && signedIn.status === "approved" && teams.body.length === 1) {
      const chosen = await ask("POST", "/v1/permissions/tenants/select", { tenantId: teams.body[0].id });
      return chosen.ok ? load() : setProblem(problemOf(chosen.status, {}));
    }
    if (isShutOut(signedIn)) return loadPage("/dashboard");
    setStart({ account: signedIn, teams: teams.body.map(({ id, name }) => ({ id, name })) });
  }, []);
  useEffect(() => void load(), [load]);

  if (problem) {
    return <main className="mx-auto max-w-xl p-6"><Notice tone="danger" action={<Button onClick={() => void load()}>{t("retry")}</Button>}>{tLoad(problem)}</Notice></main>;
  }
  if (!start) return <main className="p-6"><Loading>{t("loading")}</Loading></main>;
  return <Screens start={start} locale={locale}>{children}</Screens>;
}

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
    teamId: account.teamId,
    // Everything on the screen belongs to the team one works in, so another one starts over.
    selectTeam: (teamId) => void ask("POST", "/v1/permissions/tenants/select", { tenantId: teamId }).then(() => loadPage(`/${path.split("/")[1]}`)),
    signOut: () => window.location.assign(withBasePath("/local-signout")),
  }), [account, teams, locale, path, router, theme]);

  return <AppProvider value={app}><AppShell>{children}</AppShell></AppProvider>;
}
