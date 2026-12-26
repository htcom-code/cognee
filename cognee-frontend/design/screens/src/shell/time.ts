import { useEffect } from "react";
import { useFormatter, useNow } from "use-intl";

/** Looks again when the person comes back to the page, and now and then while it is in sight. So an approval shows without a reload. */
export function useFresh(again: () => void) {
  useEffect(() => {
    const look = () => { if (document.visibilityState === "visible") again(); };
    const timer = setInterval(look, 20_000);
    document.addEventListener("visibilitychange", look);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", look); };
  }, [again]);
}

/** The time, which goes on while the page is open. Without the interval it would stay at the moment the page was opened. */
export const useClock = () => useNow({ updateInterval: 10_000 });

/** How long ago something happened. What came in since the clock last moved happened now, and not in some seconds. */
export function useAgo() {
  const format = useFormatter(), now = useClock();
  return (time: string) => { const then = new Date(time); return format.relativeTime(then, then > now ? then : now); };
}
