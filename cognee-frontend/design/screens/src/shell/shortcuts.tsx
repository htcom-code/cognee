import { Dialog } from "@cognee-ui/core";
import { useEffect, useRef } from "react";
import { useTranslations } from "use-intl";

/** Apple keyboards have ⌘ where the others have Ctrl. */
const onApple = () => /Mac|iPhone|iPad/.test(navigator.platform);
const WRITES = "input:not([type=checkbox], [type=radio], [type=button], [type=submit], [type=file]), textarea, select, [contenteditable]:not([contenteditable=false])";
/** Something else that lies over the page. The list does not open on top of it. */
const OVER = "[role=dialog], [role=alertdialog], [role=listbox], [role=menu]";

/** Whether this is the key for the list, and the person neither writes nor has something else open. */
function asksForList(event: KeyboardEvent, open: boolean): boolean {
  if (event.key !== "/" || event.altKey || event.repeat || event.isComposing || event.defaultPrevented) return false;
  if (onApple() ? !event.metaKey || event.ctrlKey : !event.ctrlKey || event.metaKey) return false;
  if (event.target instanceof Element && event.target.closest(WRITES)) return false;
  return open || !document.querySelector(OVER);
}

/** Calls back when the key for the list is pressed. `open`: what lies over the page belongs to the help itself. */
export function useListKey(open: boolean, onKey: () => void): void {
  const latest = useRef({ open, onKey });
  useEffect(() => { latest.current = { open, onKey }; });
  useEffect(() => {
    const press = (event: KeyboardEvent) => { if (!asksForList(event, latest.current.open)) return; event.preventDefault(); latest.current.onKey(); };
    document.addEventListener("keydown", press);
    return () => document.removeEventListener("keydown", press);
  }, []);
}
/** As `aria-keyshortcuts` wants it. */
export const listKey = () => (onApple() ? "Meta+/" : "Control+/");

function useKeys() {
  const t = useTranslations("shell.help.shortcuts.keys");
  const named = (sign: string, key: Parameters<typeof t>[0]) => ({ sign, name: t(key) });
  return {
    list: [onApple() ? named("⌘", "command") : named("Ctrl", "control"), named("/", "slash")], esc: [named("Esc", "escape")], enter: [named("Enter", "enter")], line: [named("Shift", "shift"), named("Enter", "enter")],
    arrows: [named("←", "left"), named("→", "right"), named("↑", "up"), named("↓", "down")], size: [named("+", "plus"), named("−", "minus")], whole: [named("0", "zero")],
  };
}

/** Keys as they are printed on the keyboard, and read out by their names. */
function Keys({ keys }: { keys: { sign: string; name: string }[] }) {
  return (
    <span className="flex shrink-0 flex-wrap gap-1">
      {keys.map(({ sign, name }) => <kbd key={sign} className="inline-grid min-w-6 place-items-center rounded-badge border border-line-strong px-1.5 py-0.5 font-sans text-caption"><span aria-hidden>{sign}</span><span className="sr-only">{name}</span></kbd>)}
    </span>
  );
}
export const ListKeys = () => <Keys keys={useKeys().list} />;

/** Every key that does something. Whoever changes one, in search/AskForm, graph/Ask or graph/all/Picture, changes it here too. */
export function ShortcutList({ onClose }: { onClose: () => void }) {
  const t = useTranslations("shell.help.shortcuts"), places = useTranslations("shell.places"), looks = useTranslations("graph.looks"), help = useTranslations("shell.help"), keys = useKeys();
  const groups = [
    { id: "all", title: t("everywhere"), rows: [{ does: t("does.list"), keys: keys.list }, { does: t("does.close"), keys: keys.esc }] },
    { id: "writing", title: t("writing"), note: t("writingNote"), rows: [{ does: t("does.ask"), keys: keys.enter }, { does: t("does.line"), keys: keys.line }] },
    { id: "graph", title: places("graph"), note: t("graphNote", { map: looks("map"), groups: looks("groups"), filter: looks("filter") }), rows: [{ does: t("does.move"), keys: keys.arrows }, { does: t("does.size"), keys: keys.size }, { does: t("does.whole"), keys: keys.whole }, { does: t("does.release"), keys: keys.esc }] },
  ];
  return (
    <Dialog title={t("title")} description={t("note")} closeLabel={help("close")} onClose={onClose}>
      <div className="grid gap-5">
        {groups.map(({ id, title, note, rows }) => (
          <section key={id} aria-label={title}>
            <h3 className="text-control font-semibold">{title}</h3>
            {note && <p className="text-caption text-muted">{note}</p>}
            <ul className="mt-1.5 divide-y divide-line rounded-card border border-line">
              {rows.map((row) => <li key={row.does} className="flex min-h-11 items-center gap-3 px-3 py-2 text-control"><span className="min-w-0 flex-1">{row.does}</span><Keys keys={row.keys} /></li>)}
            </ul>
          </section>
        ))}
      </div>
    </Dialog>
  );
}
