import type { ReactNode } from "react";
import { useTranslations } from "use-intl";
import { AppShell } from "./AppShell";
import { useApp } from "./context";
import { linkButton } from "./link-button";
import { Outside } from "./Outside";

/** Around the pages about the server. An administrator who is in no team gets them without the menu, because nothing else in it would open. Each page has its own width, so all of them begin at the edge where the way back stands. */
export function AccountsFrame({ children }: { children: ReactNode }) {
  const t = useTranslations("start");
  const { teams, Link } = useApp();
  if (teams.length > 0) return <AppShell moreTeams>{children}</AppShell>;
  return <Outside failed={null} retry={() => {}} ready><div className="grid gap-6"><Link href="/welcome" className={`${linkButton(false)} justify-self-start`}>{t("backToStart")}</Link><div className="[&>*]:mx-0!">{children}</div></div></Outside>;
}
