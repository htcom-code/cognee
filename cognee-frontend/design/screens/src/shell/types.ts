import type { ComponentType, ReactNode } from "react";

export type Theme = "light" | "dark" | "system";
export const LANGUAGES = { en: "English", ko: "한국어" } as const;
export type Language = keyof typeof LANGUAGES;

export interface LinkProps {
  href: string;
  className?: string;
  children: ReactNode;
  onClick?: () => void;
  "aria-label"?: string;
  "aria-current"?: "page" | "true";
}

/** What the app around the screens gives them, whatever it is built with. */
export interface AppContext {
  Link: ComponentType<LinkProps>;
  /** Where the person is now, for example "/datasets/1". */
  path: string;
  go(path: string): void;
  theme: Theme;
  setTheme(theme: Theme): void;
  language: Language;
  setLanguage(language: Language): void;
  account: { email: string };
  /** The teams of the person, and the one they work in now. */
  teams: { id: string; name: string }[];
  teamId: string | null;
  selectTeam(teamId: string): void;
  signOut(): void;
}
