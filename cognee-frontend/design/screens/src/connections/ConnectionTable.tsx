import { KeyRound, Plug } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslations } from "use-intl";
import { LookBadge, RowButtons, useName, useWhen, type ListProps } from "./parts";
import type { Connection } from "./types";

/** One table for all. Below 1024 px each row is a card, and the roles keep it a table for a screen reader. */
export function ConnectionTable({ rows, label, withOwner, onManage, onEnd }: { rows: Connection[]; label: string; withOwner?: boolean } & Omit<ListProps, "data">) {
  const t = useTranslations("connections"), when = useWhen(), nameOf = useName();
  const cell = (name: string, children: ReactNode) => <td role="cell" className="px-4 py-1 text-control max-lg:flex max-lg:gap-3 lg:py-3 lg:align-top"><span aria-hidden className="w-24 shrink-0 text-caption text-muted lg:hidden">{name}</span><span className="min-w-0">{children}</span></td>;
  const heads = ["name", "teamAndAccess", "expiry", "lastUsed"] as const;
  return (
    <div className="overflow-hidden rounded-card border border-line bg-surface">
      <table role="table" aria-label={label} className="w-full border-collapse text-left max-lg:block">
        <thead role="rowgroup" className="max-lg:sr-only"><tr role="row" className="border-b border-line text-caption text-muted">{heads.map((one) => <th key={one} role="columnheader" scope="col" className="px-4 py-2 font-medium">{t(one)}</th>)}<th role="columnheader" scope="col"><span className="sr-only">{t("manage")}</span></th></tr></thead>
        <tbody role="rowgroup" className="divide-y divide-line max-lg:block">
          {rows.map((row) => (
            <tr key={row.id} role="row" className="max-lg:block max-lg:py-3">
              <td role="cell" className="px-4 py-1 lg:w-2/5 lg:py-3">
                <span className="flex items-start gap-3">
                  <ConnectionMark row={row} />
                  <span className="min-w-0"><span className="flex flex-wrap items-center gap-x-2 gap-y-1 break-words text-control font-medium">{nameOf(row)}<LookBadge row={row} /></span>
                    <span className="block break-words text-caption text-muted">{t(`methods.${row.method}`)}{row.keyStart && ` ${row.keyStart}…`}{withOwner && ` · ${row.ownerEmail}`}</span></span>
                </span>
              </td>
              {cell(t("teamAndAccess"), <><span className="block">{row.team?.name ?? t("noTeam")}</span><span className="block text-caption text-muted">{t(`accesses.${row.access}`)}</span></>)}
              {cell(t("expiry"), <><span className="block">{when.ends(row)}</span><span className="block text-caption text-muted">{t("issuedOn", { day: when.day(row.issuedAt) })}</span></>)}
              {cell(t("lastUsed"), when.used(row))}
              <td role="cell" className="px-4 py-2 lg:py-2.5 lg:align-top"><span className="flex lg:justify-end"><RowButtons row={row} onManage={onManage} onEnd={onEnd} /></span></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ConnectionMark({ row }: { row: Pick<Connection, "method"> }) {
  const Icon = row.method === "key" ? KeyRound : Plug;
  return <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-control bg-sunken"><Icon className="size-4.5" /></span>;
}
