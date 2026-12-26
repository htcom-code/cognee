import { Button, Loading, Notice } from "@cognee-ui/core";
import { useEffect, useRef, useState } from "react";
import { useTranslations } from "use-intl";
import { useApp } from "../shell/context";
import { linkButton } from "../shell/link-button";
import { Head } from "./parts";
import { CardFrame } from "./SignInPages";
import type { SignOutServer } from "./types";

/**
 * Signs out as soon as it opens. Only the server can end a login, so it says that somebody is still signed in
 * until the server has confirmed it. `onDone` opens the page to sign in.
 */
export function SignOutPage({ server, onDone }: { server: SignOutServer; onDone: () => void }) {
  const t = useTranslations("signIn"), { Link } = useApp();
  const [busy, setBusy] = useState(true), [problem, setProblem] = useState<"offline" | "unknown" | null>(null);
  const begun = useRef(false);
  async function signOut() {
    setBusy(true);
    const answer = await server.signOut();
    if (answer.ok) return onDone();
    setProblem(answer.problem);
    setBusy(false);
  }
  useEffect(() => { if (!begun.current) { begun.current = true; void signOut(); } }, []);
  return (
    <CardFrame>
      {!problem ? <><h1 className="sr-only">{t("signOutTitle")}</h1><Loading>{t("signingOut")}</Loading></> : (
        <div className="grid gap-5">
          <Head title={t("stillInTitle")} note={t("stillInNote")} />
          <Notice tone="danger">{t(`signOutProblems.${problem}`)}</Notice>
          <div className="flex flex-wrap gap-2"><Button variant="primary" busy={busy} onClick={() => void signOut()}>{t("retry")}</Button><Link href="/home" className={linkButton(false)}>{t("goBackIn")}</Link></div>
        </div>
      )}
    </CardFrame>
  );
}
