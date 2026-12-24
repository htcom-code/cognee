import { BASE_PATH } from "@/utils/withBasePath";

/** The languages the UI is translated to, as the Settings page names them. */
export const LOCALE_NAMES = { en: "English", ko: "한국어" } as const;

export type Locale = keyof typeof LOCALE_NAMES;

export const DEFAULT_LOCALE: Locale = "en";

export const LOCALE_COOKIE = "cognee_locale";

// 400 days, the longest a browser keeps a cookie.
const COOKIE_MAX_AGE_SECONDS = 400 * 24 * 60 * 60;

export function isLocale(value: string | undefined): value is Locale {
  return value !== undefined && Object.hasOwn(LOCALE_NAMES, value);
}

/** The first translated language in an Accept-Language header, by its weights. */
function localeFromHeader(acceptLanguage: string): Locale | undefined {
  return acceptLanguage
    .split(",")
    .map((entry) => {
      const [tag, ...params] = entry.trim().split(";");
      const weight = params.map((param) => param.trim()).find((param) => param.startsWith("q="));
      return { language: tag.split("-")[0].toLowerCase(), weight: weight ? Number(weight.slice(2)) : 1 };
    })
    .filter(({ weight }) => weight > 0)
    .sort((a, b) => b.weight - a.weight)
    .map(({ language }) => language)
    .find(isLocale);
}

/** The language of a request: the one chosen in Settings, else the browser's, else English. */
export function chooseLocale(chosen: string | undefined, acceptLanguage: string | null): Locale {
  if (isLocale(chosen)) return chosen;
  return localeFromHeader(acceptLanguage ?? "") ?? DEFAULT_LOCALE;
}

/**
 * The cookie that keeps the choice made in Settings. Its path is the one the UI is
 * served under, so other apps on a shared host do not receive it.
 */
export function localeCookie(locale: Locale): string {
  return `${LOCALE_COOKIE}=${locale}; path=${BASE_PATH || "/"}; max-age=${COOKIE_MAX_AGE_SECONDS}; samesite=lax`;
}
