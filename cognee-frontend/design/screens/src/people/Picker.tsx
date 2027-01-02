import { Avatar, Checkbox, SearchInput } from "@cognee-ui/core";
import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslations } from "use-intl";

export interface Pickable { id: string; kind: "person" | "agent" | "system"; name: string; note: string }

interface PickerProps {
  people: Pickable[];
  chosen: ReadonlySet<string>;
  onChange: (chosen: Set<string>) => void;
  emptyText: string;
  /** It took the place of the button that was pressed, so the keyboard goes on from here. */
  focusFirst?: boolean;
}

/** Everybody to choose from is in sight, so nobody has to know an address by heart. */
export function Picker({ people, chosen, onChange, emptyText, focusFirst }: PickerProps) {
  const t = useTranslations("people");
  const [query, setQuery] = useState("");
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (focusFirst) box.current?.focus(); }, [focusFirst]);
  const wanted = query.trim().toLowerCase();
  const found = people.filter(({ name, note }) => `${name} ${note}`.toLowerCase().includes(wanted));
  const picked = people.filter(({ id }) => chosen.has(id));
  const set = (id: string, on: boolean) => {
    const next = new Set(chosen);
    if (on) next.add(id); else next.delete(id);
    onChange(next);
  };
  if (people.length === 0) return <p className="py-2 text-control text-muted">{emptyText}</p>;
  return (
    <div ref={box} tabIndex={-1} className="grid gap-2 outline-none">
      <SearchInput aria-label={t("find")} placeholder={t("find")} value={query} onChange={(event) => setQuery(event.target.value)} />
      {picked.length > 0 && (
        <ul aria-label={t("chosen")} className="flex flex-wrap gap-1.5">
          {picked.map(({ id, name }) => (
            <li key={id} className="flex max-w-full items-center rounded-control bg-selected pl-3 text-control text-on-selected">
              <span className="truncate">{name}</span>
              <button type="button" aria-label={t("remove", { name })} className="grid size-11 shrink-0 place-items-center xl:size-8" onClick={() => set(id, false)}><X aria-hidden className="size-4" /></button>
            </li>
          ))}
        </ul>
      )}
      <ul aria-label={t("candidates")} tabIndex={-1} className="max-h-64 overflow-y-auto rounded-card border border-line p-1">
        {found.map(({ id, kind, name, note }) => (
          <li key={id}>
            <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-control px-2 py-1.5 hover:bg-sunken">
              <Checkbox checked={chosen.has(id)} aria-label={name} onCheckedChange={(checked) => set(id, checked === true)} />
              <Avatar kind={kind} name={name} />
              <span className="min-w-0 flex-1">
                <span className="block break-words text-control font-medium">{name}</span>
                {note && <span className="block break-words text-caption text-muted">{note}</span>}
              </span>
            </label>
          </li>
        ))}
        {found.length === 0 && <li className="px-2 py-4 text-control text-muted"><span role="status">{t("notFound", { query })}</span></li>}
      </ul>
    </div>
  );
}
