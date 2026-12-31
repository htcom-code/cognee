import { Button, type ButtonProps } from "@cognee-ui/core";
import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { useTranslations } from "use-intl";

/** Copies a text and says beside itself whether it worked. `get` may take a while, and gives null when it did not get all of it: then nothing is copied, and `failed` says so. */
export function CopyButton({ label, get, note, failed, variant = "ghost" }: { label: string; get: () => string | null | Promise<string | null>; /** What the copy lacks. */ note?: string; failed?: string; variant?: ButtonProps["variant"] }) {
  const t = useTranslations("connections"), [told, setTold] = useState<"copied" | "notCopied" | "failed" | null>(null), [busy, setBusy] = useState(false);
  async function copy() {
    setTold(null); setBusy(true);
    const text = await get();
    setBusy(false);
    if (text === null) return setTold("failed");
    // There is no clipboard at an address without HTTPS.
    try { await navigator.clipboard.writeText(text); setTold("copied"); } catch { setTold("notCopied"); }
  }
  const Icon = told === "copied" ? Check : Copy;
  return (
    <span className="flex w-fit max-w-full flex-wrap items-center gap-x-2">
      <Button variant={variant} busy={busy} onClick={() => void copy()}>{!busy && <Icon aria-hidden className="size-4" />}{label}</Button>
      <span role="status" className="min-w-0 text-caption text-muted">{told === "failed" ? failed : told && t(told)}{told === "copied" && note && <> {note}</>}</span>
    </span>
  );
}
