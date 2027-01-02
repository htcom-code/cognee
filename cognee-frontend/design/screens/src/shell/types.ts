import type { ComponentType, ReactNode } from "react";
import type { GraphLook } from "../graph/types";
import type { NewsServer } from "../news/types";
import type { StartServer } from "../start/types";
import type { NamedTeam } from "./team-names";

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

/** In the order in which they are shown. The addresses are up to whoever runs the server. */
export interface HelpLink { kind: "docs" | "contact" | "report" | "releases"; href: string }
export interface Help {
  links: HelpLink[];
  /** Only when the server has said that nobody is set to ask, so not while it is asked or cannot be reached. "toSet" for administrators of the server, who get the way to do it. */
  noContact?: "toSet" | "toWaitFor";
  /** Of the server. Null when it does not say. */
  version: string | null;
  /** What has changed, in the menu and at /news. Left out, the menu says nothing about it. */
  news?: NewsServer;
  /** To see the first steps again. Left out, there is no line for it. */
  steps?: Pick<StartServer, "home">;
}

/** What the app around the screens gives them, whatever it is built with. */
export interface AppContext {
  Link: ComponentType<LinkProps>;
  /** Where the person is now, for example "/datasets/1". */
  path: string;
  /** With "replace" the address takes the place of the one before, so that the way back does not lead there. */
  go(path: string, how?: "replace"): void;
  theme: Theme;
  setTheme(theme: Theme): void;
  language: Language;
  setLanguage(language: Language): void;
  /** How the person looks at the graph. Kept for the next visit like the theme, and "most" until somebody chose. */
  graphLook: GraphLook;
  setGraphLook(look: GraphLook): void;
  account: { email: string };
  /** The teams of the person, and the one they work in now. */
  teams: NamedTeam[];
  teamId: string | null;
  selectTeam(teamId: string): void;
  signOut(): void;
  /** Left out, there is no button for help. */
  help?: Help;
}
