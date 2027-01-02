import { LoaderCircle } from "lucide-react";
import { useState, type ComponentProps } from "react";
import { cn } from "../cn";

const variants = {
  primary: "bg-primary text-on-primary hover:opacity-90",
  secondary: "border border-line-strong bg-surface text-foreground hover:bg-sunken",
  ghost: "text-foreground hover:bg-sunken",
  danger: "bg-danger text-on-danger hover:opacity-90",
};

// 44 px high for a finger, lower only from 1280 px on.
const sizes = {
  normal: "h-11 px-4 xl:h-9 xl:px-3.5",
  icon: "size-11 xl:size-9",
};

export interface ButtonProps extends ComponentProps<"button"> {
  variant?: keyof typeof variants;
  size?: keyof typeof sizes;
  /** Shows that it works and takes no second press. The button keeps its focus. */
  busy?: boolean;
}

/** One that is turned off while it has the focus, such as "Save" after saving, keeps the focus until the person goes on. Otherwise they stand nowhere, and a screen reader begins at the top of the page again. */
export function Button({ variant = "secondary", size = "normal", busy = false, className, children, onClick, onFocus, onBlur, disabled = false, type = "button", ...rest }: ButtonProps) {
  const [here, setHere] = useState(false), held = disabled && here;
  return (
    <button
      type={type}
      disabled={disabled && !held}
      data-off={held || undefined}
      aria-disabled={busy || held || undefined}
      onFocus={(event) => { setHere(true); onFocus?.(event); }}
      onBlur={(event) => { setHere(false); onBlur?.(event); }}
      onClick={busy || held ? (event) => event.preventDefault() : onClick}
      className={cn(
        "inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-control text-control font-semibold transition-colors",
        "disabled:border-transparent disabled:bg-sunken disabled:text-muted disabled:opacity-100",
        "data-off:cursor-default data-off:border-transparent data-off:bg-sunken data-off:text-muted data-off:opacity-100",
        variants[variant], sizes[size], className,
      )}
      {...rest}
    >
      {busy && <LoaderCircle aria-hidden className="size-4 animate-spin" />}
      {children}
    </button>
  );
}
