/** Whoever pressed a line of a list that is gone now goes on at this title. Whoever is somewhere else on the page stays there. */
export function leadTo(title: HTMLElement | null): void {
  if (!document.activeElement || document.activeElement === document.body) title?.focus({ preventScroll: true });
}
