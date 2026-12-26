import { Button, Loading, Notice, Select } from "@cognee-ui/core";
import { LogOut, Moon, Sun } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslations } from "use-intl";
import { useApp } from "./context";
import { LANGUAGES, type Language } from "./types";

/** The name, and the settings that work without an account. */
export function OutsideHeader() {
  const t = useTranslations("shell");
  const app = useApp();
  const dark = app.theme === "dark" || (app.theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  return (
    <header className="flex h-16 items-center gap-1 px-4 sm:px-6">
      <span className="flex-1 font-heading text-title font-bold">cognee</span>
      <Select quiet aria-label={t("language")} value={app.language} onChange={app.setLanguage} options={(Object.keys(LANGUAGES) as Language[]).map((value) => ({ value, label: LANGUAGES[value] }))} />
      <Button variant="ghost" size="icon" aria-label={t(dark ? "toLight" : "toDark")} onClick={() => app.setTheme(dark ? "light" : "dark")}>{dark ? <Sun aria-hidden className="size-5" /> : <Moon aria-hidden className="size-5" />}</Button>
    </header>
  );
}

/** The page around somebody who cannot go in yet: no menu, because nothing in it would open. */
export function Outside({ failed, retry, ready, children }: { failed: string | null; retry: () => void; ready: boolean; children: ReactNode }) {
  const t = useTranslations("shell"), tStart = useTranslations("start");
  const app = useApp();
  return (
    <div className="flex min-h-dvh flex-col">
      <OutsideHeader />
      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-6 sm:px-6 sm:py-12">
        {failed ? <><h1 className="sr-only">{tStart("failedTitle")}</h1><Notice tone="danger" action={<Button onClick={retry}>{tStart("retry")}</Button>}>{failed}</Notice></>
          : !ready ? <Loading>{tStart("loading")}</Loading> : children}
      </main>
      <footer className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line px-4 py-3 text-control text-muted sm:px-6">
        <span className="min-w-0 flex-1 basis-56 break-words">{tStart("signedInAs", { email: app.account.email })}</span>
        <Button variant="ghost" onClick={app.signOut}><LogOut aria-hidden className="size-4" />{t("signOut")}</Button>
      </footer>
    </div>
  );
}
