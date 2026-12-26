import { LoaderCircle } from "lucide-react";
import type { ComponentProps } from "react";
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

export function Button({ variant = "secondary", size = "normal", busy = false, className, children, onClick, type = "button", ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      aria-disabled={busy || undefined}
      onClick={busy ? (event) => event.preventDefault() : onClick}
      className={cn(
        "inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-control text-control font-semibold transition-colors",
        "disabled:border-transparent disabled:bg-sunken disabled:text-muted disabled:opacity-100",
        variants[variant], sizes[size], className,
      )}
      {...rest}
    >
      {busy && <LoaderCircle aria-hidden className="size-4 animate-spin" />}
      {children}
    </button>
  );
}
