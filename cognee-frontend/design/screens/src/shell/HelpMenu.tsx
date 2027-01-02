import { Button, Popover } from "@cognee-ui/core";
import { CircleQuestionMark, Copy, ExternalLink } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { useTranslations } from "use-intl";
import { NewsInMenu } from "../news/parts";
import type { NewsAnswer } from "../news/types";
import { StepsWindow } from "../start/StepsWindow";
import { useAnswer, useApp } from "./context";
import { ListKeys, listKey, ShortcutList, useListKey } from "./shortcuts";
import type { Help, HelpLink } from "./types";

const row = "flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-control px-3 text-left text-control hover:bg-sunken xl:min-h-10";
const never = () => new Promise<NewsAnswer>(() => {});

/** Where to read on and whom to ask, from every page. With ⌘ or Ctrl and "/" the list of keys opens instead. */
export function HelpMenu({ help }: { help: Help }) {
  const t = useTranslations("shell.help"), again = useTranslations("start.again"), { teamId, Link } = useApp();
  const [shown, setShown] = useState<"menu" | "keys" | "steps" | null>(null), trigger = useRef<HTMLButtonElement>(null);
  const [wanted, setWanted] = useState(false), { news, steps } = help;
  // Asked when the menu opens for the first time, so that no page asks for something nobody looks at.
  const { answer, retry } = useAnswer(() => (wanted && news ? news.releases() : never()), wanted ? "wanted" : "not yet");
  const close = () => setShown(null);
  function openMenu(open: boolean) {
    setShown(open ? "menu" : null);
    if (!open) return;
    setWanted(true);
    if (answer && !answer.ok) retry();
  }
  function toWindow(which: "keys" | "steps") {
    // The menu goes away. From the question mark, so that the window gives the focus back to something that is still there.
    if (shown === "menu") trigger.current?.focus();
    setShown(which);
  }
  useListKey(shown === "menu" || shown === "keys", () => (shown === "keys" ? close() : toWindow("keys")));
  const version = answer?.ok ? answer.value.running : help.version;
  return (
    <>
      <Popover label={t("title")} open={shown === "menu"} onOpenChange={openMenu} button={<Button ref={trigger} variant="ghost" size="icon" aria-label={t("title")} aria-keyshortcuts={listKey()}><CircleQuestionMark aria-hidden className="size-5" /></Button>}>
        <ul>
          {help.links.map((link) => <li key={link.kind}><HelpAnchor link={link} onClick={close} className={row}><span className="min-w-0 flex-1">{t(`links.${link.kind}`)}</span></HelpAnchor></li>)}
          {help.noContact === "toSet" && <li><Link href="/settings/contact" onClick={close} className={row}><span className="min-w-0 flex-1 py-2">{t("noContact.set")}<span className="block text-caption text-muted">{t("noContact.setNote")}</span></span></Link></li>}
          {help.noContact === "toWaitFor" && <li className="px-3 py-2 text-control text-muted">{t(teamId ? "noContact.note" : "noContact.noteNoTeam")}{teamId && <Link href="/team/members" onClick={close} className="flex min-h-11 items-center font-semibold text-foreground underline underline-offset-4 xl:min-h-10">{t("noContact.members")}</Link>}</li>}
          {steps && teamId && <li><button type="button" onClick={() => toWindow("steps")} className={row}>{again("open")}</button></li>}
          {/* Not on a phone or in a narrow window, and not where there is only a finger. */}
          <li className="hidden sm:any-pointer-fine:block"><button type="button" onClick={() => toWindow("keys")} className={row}><span className="min-w-0 flex-1">{t("shortcuts.title")}</span><ListKeys /></button></li>
        </ul>
        {news && <NewsInMenu answer={answer} onGo={close} />}
        {version && <div className="mt-1 border-t border-line pt-1"><HelpVersion version={version} /></div>}
      </Popover>
      {shown === "keys" && <ShortcutList onClose={close} />}
      {shown === "steps" && steps && teamId && <StepsWindow server={steps} teamId={teamId} onClose={close} />}
    </>
  );
}

/** A way out of the app opens beside it, so that nothing half done is lost. An address for mail opens the mail program. */
export function HelpAnchor({ link: { href }, onClick, className, children }: { link: HelpLink; onClick?: () => void; className: string; children: ReactNode }) {
  const t = useTranslations("shell.help"), out = !href.startsWith("mailto:");
  return <a href={href} onClick={onClick} className={className} {...(out ? { target: "_blank", rel: "noreferrer" } : {})}>{children}{out && <><ExternalLink aria-hidden className="size-4 shrink-0 text-muted" /><span className="sr-only">{t("newTab")}</span></>}</a>;
}

/** Whoever is asked for help wants to know it. */
export function HelpVersion({ version }: { version: string }) {
  const t = useTranslations("shell.help"), [told, setTold] = useState<"copied" | "notCopied" | null>(null);
  async function copy() { try { await navigator.clipboard.writeText(version); setTold("copied"); } catch { setTold("notCopied"); } }
  return (
    <div className="flex items-center gap-2 pl-3 text-control text-muted">
      <span className="min-w-0 flex-1 break-words">{t("version", { version })}<span role="status" className="block text-caption">{told && t(told)}</span></span>
      <Button variant="ghost" size="icon" aria-label={t("copyVersion")} onClick={() => void copy()}><Copy aria-hidden className="size-4" /></Button>
    </div>
  );
}
