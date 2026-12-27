// Registers the DOM matchers (toBeInTheDocument and friends) for every suite.
import "@testing-library/jest-dom";

// jsdom ships no fetch API, so suites that construct a Response fail with
// "Response is not defined". enableMocks() installs the whole family
// (fetch/Response/Headers/Request) and makes global fetch the mock, which is
// what lets a test call fetchMock.mockResponseOnce(...).
//
// Do not add dontMock() here. It sets the library's isMocking predicate to a
// permanent false, and mockResponseOnce and friends only swap the
// implementation without flipping it back, so the stubbing API would be
// silently dead repo-wide and unstubbed calls would hit the real network.
// src/__tests__/fetchMocking.test.ts guards both halves of this.
import fetchMock from "jest-fetch-mock";

fetchMock.enableMocks();

// jsdom leaves these out too; browsers and Node both have them.
import { TextDecoder, TextEncoder } from "node:util";

Object.assign(globalThis, { TextDecoder, TextEncoder });

// jsdom does no layout, so it has no scrollIntoView. Node-environment suites have no Element.
if (typeof Element !== "undefined") Element.prototype.scrollIntoView = () => {};

// react-markdown and its dependencies ship ESM only. Tests see the markdown as written.
jest.mock("react-markdown", () => ({
  __esModule: true,
  default: ({ children }: { children?: string }) => children ?? null,
}));
jest.mock("remark-gfm", () => ({ __esModule: true, default: () => {} }));

// Components are rendered here without the provider from the root layout, so
// useTranslations and useLocale answer in English unless a test wraps what it
// renders in NextIntlClientProvider.
jest.mock("next-intl", () => {
  const actual = jest.requireActual("next-intl");
  const english = jest.requireActual("./src/i18n/testing").englishTranslator;
  return {
    ...actual,
    useTranslations: (namespace: string) => {
      try {
        return actual.useTranslations(namespace);
      } catch {
        return english(namespace);
      }
    },
    useLocale: () => {
      try {
        return actual.useLocale();
      } catch {
        return "en";
      }
    },
  };
});
