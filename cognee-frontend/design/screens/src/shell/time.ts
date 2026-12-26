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

export function useAgo() {
  const format = useFormatter(), now = useNow();
  return (time: string) => format.relativeTime(new Date(time), now);
}
