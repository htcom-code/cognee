import { isPage } from "./parts";
import type { SearchFound } from "./types";

/** What of a turn is worth copying, or null when there is nothing. */
export function copyOf({ way, answer, passages, code }: SearchFound): string | null {
  if (way === "answer") return answer?.trim() && !isPage(answer) ? answer : null;
  if (way === "code") return code?.places.map(({ name, file, line, about }) => `${name} (${file}${line === null ? "" : `:${line}`})${about ? `\n${about}` : ""}`).join("\n\n") || null;
  return passages?.map(({ text }) => text).join("\n\n") || null;
}

export const documentsOf = ({ passages }: SearchFound) => [...new Set(passages?.flatMap(({ document }) => document?.name ?? []) ?? [])];
