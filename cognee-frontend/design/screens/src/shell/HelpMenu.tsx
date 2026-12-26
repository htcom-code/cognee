import { Button, Popover } from "@cognee-ui/core";
import { CircleQuestionMark, Copy, ExternalLink } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useTranslations } from "use-intl";
import type { Help, HelpLink } from "./types";

/** Where to read on and whom to ask, from every page. */
export function HelpMenu({ help }: { help: Help }) {
  const t = useTranslations("shell.help"), [open, setOpen] = useState(false);
  return (
    <Popover label={t("title")} open={open} onOpenChange={setOpen} button={<Button variant="ghost" size="icon" aria-label={t("title")}><CircleQuestionMark aria-hidden className="size-5" /></Button>}>
      <ul>{help.links.map((link) => <li key={link.kind}><HelpAnchor link={link} onClick={() => setOpen(false)} className="flex min-h-11 items-center gap-3 rounded-control px-3 text-control hover:bg-sunken xl:min-h-10"><span className="min-w-0 flex-1">{t(`links.${link.kind}`)}</span></HelpAnchor></li>)}</ul>
      {help.version && <div className="mt-1 border-t border-line pt-1"><HelpVersion version={help.version} /></div>}
    </Popover>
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
