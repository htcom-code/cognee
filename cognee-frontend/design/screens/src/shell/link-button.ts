import { cn } from "@cognee-ui/core";

/** A link that looks like a button, for going somewhere. */
export const linkButton = (primary: boolean) => cn("inline-flex min-h-11 items-center justify-center rounded-control px-4 text-control font-semibold xl:min-h-9 xl:px-3.5", primary ? "bg-primary text-on-primary" : "border border-line-strong bg-surface");
