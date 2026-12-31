import { cn } from "@cognee-ui/core";
import { useId } from "react";

/** A few short choices beside one another, of which one is always taken. */
export function Segments<Value extends string>({ label, value, options, onChange }: { label: string; value: Value; options: { value: Value; label: string }[]; onChange: (value: Value) => void }) {
  const name = useId();
  return (
    <fieldset className="flex w-fit max-w-full flex-wrap gap-1 rounded-control bg-sunken p-1"><legend className="sr-only">{label}</legend>
      {options.map((one) => <label key={one.value} className={cn("flex min-h-11 cursor-pointer items-center rounded-control px-4 text-control has-focus-visible:outline-2 has-focus-visible:outline-primary", value === one.value ? "bg-surface font-semibold" : "text-muted")}><input type="radio" name={name} className="sr-only" checked={value === one.value} onChange={() => onChange(one.value)} />{one.label}</label>)}
    </fieldset>
  );
}
