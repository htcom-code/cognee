import { fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import ko from "@/i18n/messages/ko.json";
import LanguageWidget from "../elements/LanguageWidget";

const mockReload = jest.fn();
jest.mock("@/utils/reloadPage", () => ({ __esModule: true, default: () => mockReload() }));

afterEach(() => { document.cookie = "cognee_locale=; path=/; max-age=0"; });

describe("LanguageWidget", () => {
  it("shows the language in use", () => {
    render(<LanguageWidget />);
    expect(screen.getByRole("combobox", { name: "Language" })).toHaveValue("en");
  });

  it("keeps the choice in a cookie and loads the page again in that language", () => {
    render(<LanguageWidget />);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "ko" } });

    expect(document.cookie).toBe("cognee_locale=ko");
    expect(mockReload).toHaveBeenCalledTimes(1);
  });

  it("is in Korean when the page is", () => {
    render(<NextIntlClientProvider locale="ko" messages={ko}><LanguageWidget /></NextIntlClientProvider>);
    expect(screen.getByRole("combobox", { name: "언어" })).toHaveValue("ko");
  });
});
