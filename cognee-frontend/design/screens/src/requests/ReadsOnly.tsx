import { Notice } from "@cognee-ui/core";
import type { ReactNode } from "react";
import { useTranslations } from "use-intl";
import { useApp } from "../shell/context";
import { linkButton } from "../shell/link-button";

/** In place of what somebody who may only read in the team cannot do. The page of the datasets has the form to ask for more, and says who decides. */
export function ReadsOnly({ children }: { children: ReactNode }) {
  const t = useTranslations("requests"), { Link } = useApp();
  return <Notice tone="info" action={<Link href="/datasets" className={linkButton(false)}>{t("ask")}</Link>}>{children}</Notice>;
}
