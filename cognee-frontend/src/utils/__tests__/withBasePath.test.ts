import { readdirSync, readFileSync } from "fs";
import { join } from "path";

const SRC = join(__dirname, "../..");

function load(basePath?: string): (url: string) => string {
  const previous = process.env.NEXT_PUBLIC_BASE_PATH;
  if (basePath === undefined) delete process.env.NEXT_PUBLIC_BASE_PATH;
  else process.env.NEXT_PUBLIC_BASE_PATH = basePath;
  let withBasePath!: (url: string) => string;
  jest.isolateModules(() => {
    withBasePath = jest.requireActual("../withBasePath").withBasePath;
  });
  if (previous === undefined) delete process.env.NEXT_PUBLIC_BASE_PATH;
  else process.env.NEXT_PUBLIC_BASE_PATH = previous;
  return withBasePath;
}

describe("withBasePath", () => {
  it("prefixes root-relative URLs only", () => {
    const withBasePath = load("/cognee");

    expect(withBasePath("/api/me")).toBe("/cognee/api/me");
    expect(withBasePath("https://example.com/x")).toBe("https://example.com/x");
  });

  it("changes nothing at the root of a host", () => {
    expect(load()("/api/me")).toBe("/api/me");
  });

  // Such a URL works at the root and is a 404 under a base path, which nobody
  // notices without a deployment that uses one.
  it("is used for every fixed URL the browser resolves on its own", () => {
    const fixedUrl =
      /(?:src|poster)=\{?"\/|<a\s[^>]*href=\{?"\/|url\(\/|location\.(?:href = |assign\()["'`]\/|(?<![.\w])(?:global\.)?fetch\(["'`]\//;

    const offenders = (readdirSync(SRC, { recursive: true }) as string[])
      .filter((file) => /\.(tsx?|css)$/.test(file) && !file.includes("__tests__"))
      .flatMap((file) =>
        readFileSync(join(SRC, file), "utf8")
          .split("\n")
          .flatMap((line, index) => (fixedUrl.test(line) ? [`${file}:${index + 1}`] : [])),
      );

    expect(offenders).toEqual([]);
  });
});
