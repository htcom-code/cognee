import { cn } from "@cognee-ui/core";
import { Check } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslations } from "use-intl";

export interface Step { id: string; title: string; note?: string; is: "done" | "now" | "next"; body?: ReactNode }

/** The whole way in one list: what is done, what it stands at, what follows. */
export function Steps({ steps, inWindow = false }: { steps: Step[]; /** Below the title of a window. */ inWindow?: boolean }) {
  const t = useTranslations("start"), Title = inWindow ? "h3" : "h2";
  return (
    <ol className="grid">
      {steps.map(({ id, title, note, is, body }, index) => (
        <li key={id} aria-current={is === "now" ? "step" : undefined} className="grid grid-cols-[2.25rem_minmax(0,1fr)] gap-x-4">
          <span className="flex flex-col items-center">
            <span className={cn("grid size-9 shrink-0 place-items-center rounded-full text-control font-semibold", is === "done" ? "bg-success-soft text-success" : is === "now" ? "bg-primary text-on-primary" : "border border-line-strong text-muted")}>
              {is === "done" ? <Check aria-hidden className="size-4" /> : index + 1}
            </span>
            {index < steps.length - 1 && <span aria-hidden className={cn("w-0.5 flex-1", is === "done" ? "bg-success" : "bg-line")} />}
          </span>
          <div className={cn("min-w-0 pb-7 pt-1.5", is === "now" && "pb-9")}>
            <Title className={cn("text-heading", is === "next" && "text-muted")}>{title} <span className="sr-only">({t(`step.${is}`)})</span></Title>
            {note && <p className="mt-0.5 max-w-prose text-body text-muted">{note}</p>}
            {body && <div className="mt-4">{body}</div>}
          </div>
        </li>
      ))}
    </ol>
  );
}
