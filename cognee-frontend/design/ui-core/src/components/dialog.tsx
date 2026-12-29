import { X } from "lucide-react";
import { Dialog as RadixDialog } from "radix-ui";
import { useState, type ReactNode } from "react";
import { cn } from "../cn";
import { Button } from "./button";

interface DialogProps {
  title: string;
  description?: ReactNode;
  closeLabel: string;
  onClose: () => void;
  children: ReactNode;
  /** Stays in sight below what scrolls. */
  footer?: ReactNode;
  wide?: boolean;
}

/** From the bottom on a phone, in the middle from 640 px on. Only its body scrolls. */
export function Dialog({ title, description, closeLabel, onClose, children, footer, wide }: DialogProps) {
  // Radix only knows a button of its own to go back to. Without this the focus is lost, and with the keyboard one begins at the top of the page again.
  const [from] = useState(() => typeof document === "undefined" ? null : document.activeElement);
  return (
    <RadixDialog.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-40 bg-overlay" />
        <RadixDialog.Content
          // The dialog itself, so that its title is read first and no button looks chosen.
          onOpenAutoFocus={(event) => { event.preventDefault(); (event.currentTarget as HTMLElement).focus(); }}
          onCloseAutoFocus={(event) => { event.preventDefault(); if (from instanceof HTMLElement && from.isConnected) from.focus(); }}
          {...(description ? {} : { "aria-describedby": undefined })}
          className={cn(
            "fixed inset-x-0 bottom-0 z-40 flex max-h-[92dvh] flex-col overflow-hidden rounded-t-dialog border border-line bg-surface text-foreground shadow-dialog outline-none",
            "sm:inset-auto sm:left-1/2 sm:top-1/2 sm:max-h-[calc(100dvh-3rem)] sm:w-[calc(100vw-3rem)] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-dialog",
            wide ? "sm:max-w-4xl" : "sm:max-w-xl",
          )}
        >
          <header className="flex items-start gap-3 px-5 pb-3 pt-4 sm:px-6 sm:pt-5">
            <div className="min-w-0 flex-1 pt-1.5">
              <RadixDialog.Title className="text-heading">{title}</RadixDialog.Title>
              {description && <RadixDialog.Description className="mt-1 text-control text-muted">{description}</RadixDialog.Description>}
            </div>
            <RadixDialog.Close asChild><Button variant="ghost" size="icon" aria-label={closeLabel} className="-mr-2"><X aria-hidden className="size-5" /></Button></RadixDialog.Close>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5 pt-1 sm:px-6">{children}</div>
          {footer && <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-5 py-3 sm:px-6">{footer}</footer>}
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
