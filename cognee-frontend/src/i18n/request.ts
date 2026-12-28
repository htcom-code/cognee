import { cookies, headers } from "next/headers";
import { getRequestConfig } from "next-intl/server";
import { chooseLocale, LOCALE_COOKIE } from "./locale";

/** next-intl reads the language here, once per request (see next.config.ts). The layout loads the texts. */
export default getRequestConfig(async () => {
  const chosen = (await cookies()).get(LOCALE_COOKIE)?.value;
  return { locale: chooseLocale(chosen, (await headers()).get("accept-language")) };
});
