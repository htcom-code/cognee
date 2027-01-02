import { cn } from "@cognee-ui/core";
import { Check } from "lucide-react";
import { useId, useMemo, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { useTranslations } from "use-intl";

/** What stands before the text between two lines of ---, as many tools write it. It is no Markdown. */
const FRONT = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;
const OUTSIDE = /^(?:https?:|mailto:)/i;
const box = "overflow-x-auto rounded-control bg-sunken p-3 font-code text-control";
const link = "font-semibold text-primary underline underline-offset-4";

/**
 * Text in Markdown, as somebody else or a model wrote it. HTML in it stays text. Nothing is fetched: an image is a link to it.
 * `under` is the level of the heading above it, and the headings of the text go below that one, without a gap: a model often begins with ###.
 * `breaks` keeps the ends of lines, as people and models mean them in a conversation. In a document they are only where the line was full.
 */
export function Markdown({ text, under = 1, breaks, className }: { text: string; under?: 1 | 2 | 3; breaks?: boolean; className?: string }) {
  const t = useTranslations("markdown"), own = `${useId()}-`;
  const front = FRONT.exec(text), top = Math.min(6, ...[...text.matchAll(/^ {0,3}(#{1,6})\s/gm)].map(([, marks]) => marks.length));
  const components = useMemo<Components>(() => {
    const heading = (level: number) => ({ children, id }: { children?: ReactNode; id?: string }) => {
      const Heading = `h${Math.min(Math.max(level - top, 0) + under + 1, 6)}` as "h2";
      return <Heading id={id} className={cn("mt-3 break-words font-semibold first:mt-0", level === 1 ? "text-title" : level === 2 ? "text-heading" : "text-body")}>{children}</Heading>;
    };
    return {
      h1: heading(1), h2: heading(2), h3: heading(3), h4: heading(4), h5: heading(5), h6: heading(6),
      p: ({ children }) => <p className={cn("break-words", breaks && "whitespace-pre-line")}>{children}</p>,
      // The end of the line stands after it, and is kept already.
      ...(breaks && { br: () => null }),
      // A path within the documents leads nowhere here, so it stays text. The footnotes lead to each other.
      a: ({ href, children, id, "aria-label": label }) => href?.startsWith(`#${own}`) ? <a id={id} href={href} aria-label={label} className={link}>{children}</a>
        : href && OUTSIDE.test(href) ? <a href={href} target="_blank" rel="noopener noreferrer" className={cn(link, "break-words")}>{children}<span className="sr-only"> {t("newTab")}</span></a> : <span>{children}</span>,
      img: ({ src, alt }) => typeof src === "string" && OUTSIDE.test(src) ? <a href={src} target="_blank" rel="noopener noreferrer" className={cn(link, "break-words")}>{t("image", { about: alt || src })}<span className="sr-only"> {t("newTab")}</span></a> : <span className="text-muted">{t("image", { about: alt || String(src ?? "") })}</span>,
      ul: ({ children, className: kind }) => <ul className={cn("grid gap-1.5 pl-6", kind?.includes("task") ? "list-none pl-0" : "list-disc")}>{children}</ul>,
      ol: ({ children, start }) => <ol start={start} className="grid list-decimal gap-1.5 pl-6">{children}</ol>,
      li: ({ children, id, className: kind }) => <li id={id} className={cn("min-w-0 break-words [&>ol]:mt-1.5 [&>p+p]:mt-2 [&>ul]:mt-1.5", kind?.includes("task") && "[&>ol]:ml-7 [&>ul]:ml-7")}>{children}</li>,
      input: ({ checked }) => <span role="img" aria-label={t(checked ? "done" : "open")} className="mr-2 inline-grid size-5 place-items-center rounded-badge border border-line-strong align-text-bottom">{checked && <Check aria-hidden className="size-3.5" />}</span>,
      blockquote: ({ children }) => <blockquote className="grid gap-3 border-l-2 border-line-strong pl-4 text-muted">{children}</blockquote>,
      hr: () => <hr className="border-line" />,
      pre: ({ children }) => <pre tabIndex={0} className={cn(box, "[&>code]:bg-transparent [&>code]:p-0")}>{children}</pre>,
      code: ({ children }) => <code className="rounded-badge bg-sunken px-1 font-code text-control">{children}</code>,
      table: ({ children }) => <div role="region" aria-label={t("table")} tabIndex={0} className="overflow-x-auto"><table className="w-full text-left text-control">{children}</table></div>,
      thead: ({ children }) => <thead className="border-b border-line-strong">{children}</thead>,
      tbody: ({ children }) => <tbody className="divide-y divide-line">{children}</tbody>,
      th: ({ children, style }) => <th scope="col" style={style} className="px-3 py-2 font-semibold">{children}</th>,
      td: ({ children, style }) => <td style={style} className="px-3 py-2 align-top">{children}</td>,
    };
  }, [t, under, top, breaks, own]);
  return (
    <div data-prose className={cn("grid min-w-0 max-w-prose grid-cols-[minmax(0,1fr)] gap-3 text-body", className)}>
      {front?.[1].trim() && <pre tabIndex={0} aria-label={t("front")} className={box}>{front[1]}</pre>}
      <ReactMarkdown remarkPlugins={[remarkGfm]} remarkRehypeOptions={{ clobberPrefix: own, footnoteLabel: t("footnotes"), footnoteBackLabel: t("back") }} components={components}>{front ? text.slice(front[0].length) : text}</ReactMarkdown>
    </div>
  );
}
