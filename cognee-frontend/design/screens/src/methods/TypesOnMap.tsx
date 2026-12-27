import { Button, cn } from "@cognee-ui/core";
import { Trash2 } from "lucide-react";
import { Fragment } from "react";
import { useTranslations } from "use-intl";
import { TypeForm, withoutType, type TypesProps } from "./parts";

/** With more types than these the names of all relations would cover one another. Then only those of the open type are told. */
const ROOM = 6;

/** A long name goes on in the next line between its words, as in ProjectRecord. */
const words = (name: string) => name.split(/(?<=[a-z0-9])(?=[A-Z])/).map((word, at) => <Fragment key={at}>{at > 0 && <wbr />}{word}</Fragment>);

/** The types and their relations as a picture. What is pressed opens beside it. */
export function TypesOnMap({ types, onChange, faults, tried, open, setOpen }: TypesProps) {
  const t = useTranslations("methods"), chosen = types.find(({ id }) => id === open) ?? types[0];
  const place = new Map(types.map(({ id }, at) => {
    if (types.length === 1) return [id, { x: 50, y: 50 }];
    const angle = (at / types.length) * 2 * Math.PI - Math.PI / 2;
    return [id, { x: 50 + Math.cos(angle) * 34, y: 50 + Math.sin(angle) * 38 }];
  }));
  const lines = types.flatMap((from) => from.relations.filter(({ to }) => to !== from.id && place.has(to)).map((one) => ({ ...one, from: from.id, a: place.get(from.id)!, b: place.get(one.to)! })));
  const lit = (one: { from: string; to: string }) => one.from === chosen.id || one.to === chosen.id;
  // Several relations from one type to the same other one share a line, and so their names stand together.
  const named = lines.filter((one, at) => (types.length <= ROOM || lit(one)) && lines.findIndex(({ from, to }) => from === one.from && to === one.to) === at).map((one) => lines.filter(({ from, to }) => from === one.from && to === one.to));
  return (
    <div className="grid items-start gap-5 lg:grid-cols-2">
      <div className="relative aspect-square lg:sticky lg:top-20 w-full overflow-hidden rounded-card border border-line bg-sunken">
        <svg aria-hidden viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full">{lines.map((one) => <line key={one.id} x1={one.a.x} y1={one.a.y} x2={one.b.x} y2={one.b.y} vectorEffect="non-scaling-stroke" strokeWidth={lit(one) ? 2 : 1} className={lit(one) ? "stroke-primary" : "stroke-line-strong"} />)}</svg>
        {named.map((same) => { const { id, a, b } = same[0]; return <span key={id} className={cn("absolute w-max max-w-32 text-center -translate-x-1/2 -translate-y-1/2 rounded-badge bg-sunken px-1 text-caption text-muted", !lit(same[0]) && "max-sm:hidden")} style={{ left: `${a.x * 0.6 + b.x * 0.4}%`, top: `${a.y * 0.6 + b.y * 0.4}%` }}>{same.map(({ name }) => name || t("unnamed")).join(", ")}</span>; })}
        {types.map((type) => (
          <button key={type.id} type="button" aria-pressed={type === chosen} onClick={() => setOpen(type.id)} style={{ left: `${place.get(type.id)!.x}%`, top: `${place.get(type.id)!.y}%` }}
            className={cn("absolute min-h-11 w-max max-w-[30%] break-words -translate-x-1/2 -translate-y-1/2 cursor-pointer rounded-control border px-2 text-control sm:px-3 font-semibold", type === chosen ? "border-primary bg-selected text-on-selected" : "border-line-strong bg-surface", tried && [type, ...type.properties, ...type.relations].some(({ id }) => faults.has(id)) && "border-danger")}>{type.name ? words(type.name) : t("unnamed")}</button>
        ))}
      </div>
      <section key={chosen.id} aria-label={chosen.name || t("unnamed")} className="grid gap-4 rounded-card border border-line bg-surface p-4 sm:p-5">
        <div className="flex items-center gap-2"><h3 className="min-w-0 flex-1 break-words text-heading">{chosen.name || t("unnamed")}</h3><Button variant="ghost" size="icon" aria-label={t("removeNamed", { name: chosen.name || t("unnamed") })} onClick={() => { onChange(withoutType(types, chosen.id)); setOpen(null); }}><Trash2 aria-hidden className="size-4" /></Button></div>
        <TypeForm type={chosen} types={types} onChange={onChange} faults={faults} tried={tried} />
      </section>
    </div>
  );
}
