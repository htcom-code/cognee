import { Badge, Button, Dialog, Loading, Notice } from "@cognee-ui/core";
import { FileCode } from "lucide-react";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { useAnswer } from "../shell/context";
import type { CodeFound, CodePlace, SearchResult } from "./types";

export type CodeOf = (file: string) => Promise<SearchResult<CodePlace[]>>;
const STEP = 5;

/** Where the words of a question stand in the code. With `codeOf` a file opens and shows what else is known of it. */
export function CodePlaces({ found: { places, total }, codeOf }: { found: CodeFound; codeOf?: CodeOf }) {
  const t = useTranslations("search"), [shown, setShown] = useState(STEP), [file, setFile] = useState<string | null>(null);
  if (places.length === 0) return <div className="grid gap-1 rounded-card border border-line bg-surface px-4 py-3"><p className="text-body">{t("code.nothing")}</p><p className="text-control text-muted">{t("code.nothingNote")}</p></div>;
  return (
    <section aria-label={t("code.found")} className="grid min-w-0 gap-3">
      <div><h2 className="text-control font-semibold">{t("code.count", { count: total })}</h2><p className="text-caption text-muted">{t("code.noModel")}</p></div>
      <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">{places.slice(0, shown).map((one) => {
        const where = one.file === TOP ? t("code.top") : `${one.file}${one.line === null ? "" : `:${one.line}`}`, inside = <><FileCode aria-hidden className="size-4 shrink-0" />{namesFile(one) && one.line !== null ? <span>{t("code.line", { line: one.line })}</span> : <span className="min-w-0 break-all font-code">{where}</span>}</>;
        return (
          <li key={one.id} className="grid min-w-0 gap-1 px-4 py-3"><Place one={one} />
            {codeOf ? <button type="button" aria-label={t("code.openFile", { file: where })} onClick={() => setFile(one.file)} className="flex min-h-11 w-fit max-w-full cursor-pointer items-center gap-2 text-left text-control text-primary underline underline-offset-4 xl:min-h-9">{inside}</button> : <p className="flex items-center gap-2 text-control">{inside}</p>}
          </li>
        );
      })}</ul>
      {shown < places.length ? <Button className="justify-self-center" onClick={() => setShown((count) => count + STEP)}>{t("more")}</Button> : total > places.length && <p className="text-caption text-muted">{t("code.best", { count: places.length })}</p>}
      {file !== null && codeOf && <InFile file={file} codeOf={codeOf} onClose={() => setFile(null)} />}
    </section>
  );
}

/** What the server calls the top folder of a repository. */
const TOP = ".";
/** A heading of a text file is called by its file and a mark: "docs/guide.md#set-up". The file is not said a second time then. */
const namesFile = ({ name, file }: CodePlace) => name.startsWith(`${file}#`);

function Place({ one, inFile = false }: { one: CodePlace; /** The file stands above it already. */ inFile?: boolean }) {
  const { kind, about } = one, name = inFile && namesFile(one) ? one.name.slice(one.file.length) : one.name;
  const t = useTranslations("search.code.kinds"), c = useTranslations("search.code");
  return <><p className="flex flex-wrap items-center gap-2"><span className="min-w-0 break-all font-code text-control font-semibold">{name === TOP ? c("top") : name}</span>{kind !== "other" && <Badge>{t(kind)}</Badge>}</p>{about && <p className="max-w-prose whitespace-pre-wrap break-words text-control text-muted">{about}</p>}</>;
}

function InFile({ file, codeOf, onClose }: { file: string; codeOf: CodeOf; onClose: () => void }) {
  const t = useTranslations("search"), { answer, retry } = useAnswer(() => codeOf(file), file);
  return (
    <Dialog title={file === TOP ? t("code.top") : file} description={t("code.fileNote")} closeLabel={t("close")} onClose={onClose} footer={<Button onClick={onClose}>{t("close")}</Button>}>
      {!answer ? <Loading>{t("loading")}</Loading> : !answer.ok ? <Notice tone="danger" action={answer.problem !== "gone" && answer.problem !== "notAllowed" && <Button onClick={retry}>{t("retry")}</Button>}>{t(`problems.${answer.problem}`)}</Notice>
        : answer.value.length === 0 ? <p className="text-control text-muted">{t("code.fileEmpty")}</p>
        : <ol className="divide-y divide-line">{answer.value.map((one) => <li key={one.id} className="grid gap-1 py-3"><Place one={one} inFile />{one.line !== null && <p className="text-caption text-muted">{t("code.line", { line: one.line })}</p>}</li>)}</ol>}
    </Dialog>
  );
}
