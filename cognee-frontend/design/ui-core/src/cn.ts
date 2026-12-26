import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// Without the names, `text-caption` and `text-muted` would count as one kind and one would be dropped.
const merge = extendTailwindMerge({
  extend: {
    classGroups: {
      "font-size": [{ text: ["caption", "control", "body", "heading", "title"] }],
      rounded: [{ rounded: ["control", "card", "dialog", "badge", "full"] }],
    },
  },
});

export function cn(...values: ClassValue[]): string {
  return merge(clsx(values));
}
