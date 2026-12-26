import { Button, cn } from "@cognee-ui/core";
import { ChevronDown, Trash2 } from "lucide-react";
import { useTranslations } from "use-intl";
import { TypeForm, withoutType, type TypesProps } from "./parts";

/** Each type is a line that reads as a sentence, and opens in its place to be changed. */
export function TypesInWords(props: TypesProps) {
  const { types, onChange, faults, tried, open, setOpen } = props;
  const t = useTranslations("methods");
  const nameOf = (id: string) => types.find((one) => one.id === id)?.name || t("unnamed");
  return (
    <ul aria-label={t("types")} className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
      {types.map((type) => {
        const isOpen = open === type.id, name = type.name || t("unnamed");
        const wrong = tried && [type, ...type.properties, ...type.relations].some(({ id }) => faults.has(id));
        return (
          <li key={type.id}>
            <div className="flex items-start gap-1 pr-1">
              <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : type.id)} className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-start gap-3 rounded-control px-4 py-3 text-left">
                <ChevronDown aria-hidden className={cn("mt-1 size-4 shrink-0 text-muted", !isOpen && "-rotate-90")} />
                <span className="min-w-0 flex-1">
                  <span className="block break-words text-body font-semibold">{name}</span>
                  {wrong && !isOpen && <span className="block text-caption text-danger">{t("hasFault")}</span>}
                  {!isOpen && type.note && <span className="block break-words text-control text-muted">{type.note}</span>}
                  {!isOpen && <span className="mt-1 block break-words text-control">{t("known", { names: [t("itsName"), ...type.properties.map((one) => one.name || t("unnamed"))].join(", ") })}</span>}
                  {!isOpen && type.relations.map((one) => <span key={one.id} className="block break-words text-control">{one.name || t("unnamed")} → <strong className="font-semibold">{nameOf(one.to)}</strong>{one.many && ` (${t("toMany")})`}</span>)}
                </span>
              </button>
              <Button variant="ghost" size="icon" className="mt-1" aria-label={t("removeNamed", { name })} onClick={() => { onChange(withoutType(types, type.id)); if (isOpen) setOpen(null); }}><Trash2 aria-hidden className="size-4" /></Button>
            </div>
            {isOpen && <div className="px-4 pb-5 sm:pl-11"><TypeForm type={type} types={types} onChange={onChange} faults={faults} tried={tried} /></div>}
          </li>
        );
      })}
    </ul>
  );
}
