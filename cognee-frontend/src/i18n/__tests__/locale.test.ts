import { chooseLocale, localeCookie } from "../locale";

describe("chooseLocale", () => {
  it("takes the language chosen in Settings before the browser's", () => {
    expect(chooseLocale("en", "ko-KR,ko;q=0.9")).toBe("en");
    expect(chooseLocale("ko", "en-US")).toBe("ko");
  });

  it.each([
    ["ko-KR,ko;q=0.9,en-US;q=0.8", "ko"],
    ["en-US,en;q=0.9,ko;q=0.8", "en"],
    ["en;q=0.5, ko;q=0.9", "ko"],
    ["fr-FR,fr;q=0.9,ko;q=0.5", "ko"],
    ["ko;q=0,fr", "en"],
  ])("follows the browser's languages: %s", (header, locale) => {
    expect(chooseLocale(undefined, header)).toBe(locale);
  });

  it.each([null, "", "fr-FR", "*"])("is English when the browser asks for no translated language: %p", (header) => {
    expect(chooseLocale(undefined, header)).toBe("en");
  });

  it.each(["fr", "", "toString"])("ignores a cookie that names no translated language: %p", (chosen) => {
    expect(chooseLocale(chosen, "ko")).toBe("ko");
  });
});

describe("localeCookie", () => {
  const basePath = process.env.NEXT_PUBLIC_BASE_PATH;

  afterEach(() => {
    if (basePath === undefined) delete process.env.NEXT_PUBLIC_BASE_PATH;
    else process.env.NEXT_PUBLIC_BASE_PATH = basePath;
    jest.resetModules();
  });

  it("covers the whole host when the UI is at its root", () => {
    expect(localeCookie("ko")).toMatch(/^cognee_locale=ko; path=\/;/);
  });

  // Without a trailing slash: "/brain/" would leave out the page at "/brain" itself.
  it("covers only the path the UI is served under", async () => {
    process.env.NEXT_PUBLIC_BASE_PATH = "/brain";
    jest.resetModules();
    const { localeCookie: cookieUnderPath } = await import("../locale");

    expect(cookieUnderPath("ko")).toMatch(/^cognee_locale=ko; path=\/brain;/);
  });
});
