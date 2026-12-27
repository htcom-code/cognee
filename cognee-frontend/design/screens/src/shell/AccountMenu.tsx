import { Avatar, Popover } from "@cognee-ui/core";
import { LogOut, UserRound } from "lucide-react";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { useApp } from "./context";

const line = "flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-control px-3 text-left text-control hover:bg-sunken xl:min-h-10";

/** Who is signed in, and the way out, from every page. */
export function AccountMenu() {
  const t = useTranslations("shell"), { account, Link, signOut } = useApp(), [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <Popover label={t("account")} open={open} onOpenChange={setOpen} button={<button type="button" aria-label={t("yourAccount", { email: account.email })} className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-full"><Avatar kind="person" name={account.email} /></button>}>
      <p className="border-b border-line px-3 py-2.5"><span className="block text-caption text-muted">{t("signedInAs")}</span><span className="block break-words text-control font-semibold">{account.email}</span></p>
      <ul className="pt-1">
        <li><Link href="/settings/profile" onClick={close} className={line}><UserRound aria-hidden className="size-4 text-muted" />{t("profile")}</Link></li>
        <li><button type="button" className={line} onClick={() => { close(); signOut(); }}><LogOut aria-hidden className="size-4 text-muted" />{t("signOut")}</button></li>
      </ul>
    </Popover>
  );
}
