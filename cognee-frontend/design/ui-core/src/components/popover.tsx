import { Popover as RadixPopover } from "radix-ui";
import type { ReactNode } from "react";

/** A small panel at the button that opens it. It closes with Escape, and when something else is pressed. */
export function Popover({ label, button, wide, open, onOpenChange, children }: { label: string; button: ReactNode; /** For names and addresses beside something else. */ wide?: boolean; open: boolean; onOpenChange: (open: boolean) => void; children: ReactNode }) {
  return (
    <RadixPopover.Root open={open} onOpenChange={onOpenChange}>
      <RadixPopover.Trigger asChild>{button}</RadixPopover.Trigger>
      <RadixPopover.Portal>
        <RadixPopover.Content
          aria-label={label}
          // The panel itself: left alone, the focus passes over links and lands on the first button, however far down.
          onOpenAutoFocus={(event) => { event.preventDefault(); (event.currentTarget as HTMLElement).focus(); }}
          align="end" sideOffset={4} collisionPadding={12} className={`${wide ? "w-96" : "w-72"} z-40 max-h-(--radix-popover-content-available-height) max-w-(--radix-popover-content-available-width) overflow-y-auto rounded-card border border-line bg-surface p-1 text-foreground shadow-dialog outline-none`}
        >{children}</RadixPopover.Content>
      </RadixPopover.Portal>
    </RadixPopover.Root>
  );
}
