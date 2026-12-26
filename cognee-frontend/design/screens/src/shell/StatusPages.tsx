import { Button } from "@cognee-ui/core";
import type { ReactNode } from "react";
import { useTranslations } from "use-intl";
import { useApp } from "./context";
import { linkButton } from "./link-button";

function Status({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return <div className="mx-auto grid max-w-2xl justify-items-start gap-3 py-10"><h1 className="text-title">{title}</h1><p className="text-body text-muted">{note}</p><div className="mt-2">{children}</div></div>;
}

/** For an address that leads nowhere. It stands inside of the AppShell. */
export function NotFoundPage() {
  const t = useTranslations("status");
  const { Link } = useApp();
  return <Status title={t("notFound")} note={t("notFoundNote")}><Link href="/home" className={linkButton(true)}>{t("toHome")}</Link></Status>;
}

/** For a page that broke while it was drawn. It stands inside of the AppShell. */
export function ErrorPage({ onRetry }: { onRetry: () => void }) {
  const t = useTranslations("status");
  return <div role="alert"><Status title={t("error")} note={t("errorNote")}><Button variant="primary" onClick={onRetry}>{t("retry")}</Button></Status></div>;
}
