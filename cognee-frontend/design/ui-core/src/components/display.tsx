import { Bot, CircleAlert, CircleCheck, Info, KeyRound, LoaderCircle, TriangleAlert, Users } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../cn";

const tones = {
  plain: "bg-sunken text-foreground",
  selected: "bg-selected text-on-selected",
  success: "bg-success-soft text-success",
  warning: "bg-warning-soft text-warning",
  danger: "bg-danger-soft text-danger",
};

export function Badge({ tone = "plain", children, className }: { tone?: keyof typeof tones; children: ReactNode; className?: string }) {
  return <span className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded-badge px-2 py-0.5 text-caption font-medium", tones[tone], className)}>{children}</span>;
}

const kinds = { person: "bg-person rounded-full", agent: "bg-agent rounded-control", system: "bg-system rounded-control", team: "bg-primary text-on-primary rounded-control" };

/** A person has the first letter, everything else an icon and a square shape. */
export function Avatar({ kind, name, className }: { kind: keyof typeof kinds; name: string; className?: string }) {
  const Icon = { person: null, agent: Bot, system: KeyRound, team: Users }[kind];
  return (
    <span aria-hidden className={cn("grid size-9 shrink-0 place-items-center text-control font-semibold text-on-kind", kinds[kind], className)}>
      {Icon ? <Icon className="size-4.5" /> : [...name.trim()][0]?.toUpperCase()}
    </span>
  );
}

const notices = { info: Info, success: CircleCheck, warning: TriangleAlert, danger: CircleAlert };

export function Notice({ tone, children, action }: { tone: keyof typeof notices; children: ReactNode; action?: ReactNode }) {
  const Icon = notices[tone];
  return (
    <div role={tone === "danger" ? "alert" : "status"} className={cn("flex flex-wrap items-center gap-x-3 gap-y-2 rounded-card px-3 py-2.5 text-control", tones[tone === "info" ? "plain" : tone])}>
      <span className="flex min-w-0 flex-1 basis-60 items-start gap-2"><Icon aria-hidden className="mt-0.5 size-4 shrink-0" /><span className="min-w-0">{children}</span></span>
      {action}
    </div>
  );
}

export function Loading({ children }: { children: ReactNode }) {
  return <p role="status" className="flex items-center gap-2 py-6 text-control text-muted"><LoaderCircle aria-hidden className="size-4 animate-spin" />{children}</p>;
}
