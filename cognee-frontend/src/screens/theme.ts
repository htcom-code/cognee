import type { Theme } from "@cognee-ui/screens";

const THEME_KEY = "cognee_theme";

/**
 * Runs in <head>, before the first paint: a page that turns dark afterwards flashes.
 * The styles know data-theme="dark" only, so "system" is resolved here too.
 */
export const THEME_SCRIPT = `(function(){var m=matchMedia("(prefers-color-scheme: dark)");function set(){var t=null;try{t=localStorage.getItem("${THEME_KEY}")}catch(e){}`
  + `document.documentElement.dataset.theme=t==="dark"||(t!=="light"&&m.matches)?"dark":"light"}`
  + `set();m.addEventListener("change",set);addEventListener("cognee-theme",set)})()`;

export function readTheme(): Theme {
  const chosen = localStorage.getItem(THEME_KEY);
  return chosen === "light" || chosen === "dark" ? chosen : "system";
}

export function saveTheme(theme: Theme): void {
  localStorage.setItem(THEME_KEY, theme);
  window.dispatchEvent(new Event("cognee-theme"));
}
