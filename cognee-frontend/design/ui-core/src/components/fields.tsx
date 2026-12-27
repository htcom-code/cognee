import { Check, ChevronDown, Search } from "lucide-react";
import { Checkbox as RadixCheckbox, RadioGroup as RadixRadio, Select as RadixSelect } from "radix-ui";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "../cn";

const field = "h-11 w-full rounded-control border border-line-strong bg-surface px-3 text-body text-foreground placeholder:text-muted xl:h-9 xl:text-control aria-invalid:border-danger";

export function Input({ className, ...rest }: ComponentProps<"input">) {
  return <input className={cn(field, className)} {...rest} />;
}

export function Textarea({ className, rows = 3, ...rest }: ComponentProps<"textarea">) {
  return <textarea rows={rows} className={cn("w-full rounded-control border border-line-strong bg-surface px-3 py-2 text-body text-foreground placeholder:text-muted xl:text-control", className)} {...rest} />;
}

export function SearchInput({ className, ...rest }: ComponentProps<"input">) {
  return (
    <span className={cn("relative block", className)}>
      <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
      <input type="search" className={cn(field, "pl-9")} {...rest} />
    </span>
  );
}

/** The box alone. Put it in a label with its text. */
export function Checkbox({ className, ...rest }: ComponentProps<typeof RadixCheckbox.Root>) {
  return (
    <RadixCheckbox.Root
      className={cn("grid size-5 shrink-0 place-items-center rounded-badge border border-line-strong bg-surface data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=checked]:text-on-primary", className)}
      {...rest}
    >
      <RadixCheckbox.Indicator><Check aria-hidden className="size-4" strokeWidth={3} /></RadixCheckbox.Indicator>
    </RadixCheckbox.Root>
  );
}

export interface Option<Value extends string> { value: Value; label: string; note?: string; icon?: ReactNode }

interface SelectProps<Value extends string> {
  value: Value;
  options: Option<Value>[];
  onChange: (value: Value) => void;
  "aria-label": string;
  disabled?: boolean;
  /** What a value outside of the options is called. */
  otherwise?: string;
  quiet?: boolean;
  /** Which edge of the button the list keeps to. "start" is for one that stands at the left. */
  align?: "start" | "end";
  className?: string;
}

export function Select<Value extends string>({ value, options, onChange, disabled, otherwise, quiet, align = "end", className, ...rest }: SelectProps<Value>) {
  return (
    <RadixSelect.Root value={value} onValueChange={(next) => onChange(next as Value)} disabled={disabled}>
      <RadixSelect.Trigger
        aria-label={rest["aria-label"]}
        className={cn("inline-flex h-11 min-w-0 max-w-full shrink-0 items-center justify-between gap-2 whitespace-nowrap rounded-control border px-3 text-control text-foreground xl:h-9",
          quiet ? "border-transparent bg-transparent hover:bg-sunken" : "border-line-strong bg-surface", "disabled:text-muted", className)}
      >
        <span className="min-w-0 truncate">{options.find((option) => option.value === value)?.label ?? otherwise}</span>
        <ChevronDown aria-hidden className="size-4 shrink-0" />
      </RadixSelect.Trigger>
      <RadixSelect.Portal>
        <RadixSelect.Content position="popper" sideOffset={4} align={align} className="z-50 max-h-(--radix-select-content-available-height) max-w-80 overflow-auto rounded-card border border-line bg-surface p-1 text-foreground shadow-dialog">
          <RadixSelect.Viewport>
            {options.map((option) => (
              <RadixSelect.Item key={option.value} value={option.value}
                className="relative flex min-h-11 flex-col justify-center rounded-control py-1.5 pl-3 pr-9 text-control outline-none data-highlighted:bg-selected data-highlighted:text-on-selected xl:min-h-9">
                <RadixSelect.ItemText>{option.label}</RadixSelect.ItemText>
                {option.note && <span className="text-caption opacity-80">{option.note}</span>}
                <RadixSelect.ItemIndicator className="absolute right-3 top-1/2 -translate-y-1/2"><Check aria-hidden className="size-4" /></RadixSelect.ItemIndicator>
              </RadixSelect.Item>
            ))}
          </RadixSelect.Viewport>
        </RadixSelect.Content>
      </RadixSelect.Portal>
    </RadixSelect.Root>
  );
}

interface ChoiceCardsProps<Value extends string> {
  value: Value;
  options: Option<Value>[];
  onChange: (value: Value) => void;
  "aria-label": string;
  className?: string;
}

/** One of a few, each with a sentence that says what it means. */
export function ChoiceCards<Value extends string>({ value, options, onChange, className, ...rest }: ChoiceCardsProps<Value>) {
  return (
    <RadixRadio.Root value={value} onValueChange={(next) => onChange(next as Value)} aria-label={rest["aria-label"]} className={cn("grid gap-2", className)}>
      {options.map((option) => (
        <RadixRadio.Item key={option.value} value={option.value}
          className="group flex min-h-11 items-start gap-3 rounded-card border border-line-strong bg-surface p-3 text-left data-[state=checked]:border-primary data-[state=checked]:bg-selected data-[state=checked]:text-on-selected">
          <span aria-hidden className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border border-line-strong bg-surface group-data-[state=checked]:border-primary">
            <span className="size-2.5 rounded-full bg-primary opacity-0 group-data-[state=checked]:opacity-100" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2 text-control font-semibold">{option.icon}{option.label}</span>
            {option.note && <span className="mt-0.5 block text-caption text-muted group-data-[state=checked]:text-on-selected">{option.note}</span>}
          </span>
        </RadixRadio.Item>
      ))}
    </RadixRadio.Root>
  );
}
