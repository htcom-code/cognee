import { Button, Dialog } from "@cognee-ui/core";
import { useEffect, useRef, useState } from "react";
import { useTranslations } from "use-intl";

/**
 * Asks before something that is not saved gets lost: by a link in the app, and by closing or reloading the page.
 * The way back of the browser is not covered, as only the router of the app knows of it. Show what it returns.
 */
export function useAskBeforeLeaving(unsaved: boolean) {
  const t = useTranslations("shell.leaving"), [link, setLink] = useState<HTMLAnchorElement | null>(null), sure = useRef(false);
  useEffect(() => {
    if (!unsaved) return;
    const closing = (event: BeforeUnloadEvent) => { if (!sure.current) event.preventDefault(); };
    const pressed = (event: MouseEvent) => {
      const to = (event.target as Element | null)?.closest?.("a");
      // What opens beside the page leaves it as it is, and so does a jump within it.
      if (!to || sure.current || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || (to.target && to.target !== "_self") || !to.getAttribute("href")?.startsWith("/")) return;
      event.preventDefault();
      event.stopPropagation();
      setLink(to);
    };
    addEventListener("beforeunload", closing);
    document.addEventListener("click", pressed, true);
    return () => { removeEventListener("beforeunload", closing); document.removeEventListener("click", pressed, true); };
  }, [unsaved]);
  if (!link) return null;
  // The link itself is pressed again, so that the router of the app does what it always does.
  const leave = () => { sure.current = true; setLink(null); link.click(); setTimeout(() => { sure.current = false; }, 1000); };
  return (
    <Dialog title={t("title")} closeLabel={t("close")} onClose={() => setLink(null)} footer={<><Button onClick={() => setLink(null)}>{t("stay")}</Button><Button variant="danger" onClick={leave}>{t("leave")}</Button></>}>
      <p className="text-body">{t("note")}</p>
    </Dialog>
  );
}
