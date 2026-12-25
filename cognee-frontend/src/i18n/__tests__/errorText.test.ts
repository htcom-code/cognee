import { createTranslator } from "use-intl/core";
import { errorText, KNOWN_ERRORS } from "../errorText";
import en from "../messages/en.json";
import ko from "../messages/ko.json";
import { englishTranslator } from "../testing";

const english = englishTranslator("errors");
const korean = createTranslator({ locale: "ko", messages: ko as unknown as typeof en, namespace: "errors" });

describe("errorText", () => {
  it.each(KNOWN_ERRORS.map(([pattern, key, ...names]) => ({ key, pattern, names })))(
    "$key: what $pattern captures fills the placeholders of its text",
    ({ key, pattern, names }) => {
      const captures = new RegExp(`${pattern.source}|`).exec("")!.length - 1;
      const placeholders = [...en.errors.known[key].matchAll(/\{(\w+)\}/g)].map((match) => match[1]);

      expect(names).toHaveLength(captures);
      expect([...names].sort()).toEqual(placeholders.sort());
    },
  );

  it("keeps the English message as it was", () => {
    expect(errorText("Delete failed: 503", english)).toBe("Delete failed: 503");
    expect(errorText("Upload cancelled", english)).toBe("Upload cancelled");
  });

  it("translates a known message with its values", () => {
    expect(errorText("Delete failed: 503", korean)).toBe("삭제하지 못했습니다(오류 503)");
    expect(errorText("google_drive is not connected", korean)).toContain("Google Drive");
  });

  it("knows a refusal of the API, which ends with the name of the error", () => {
    const refusal = "Request owner does not have necessary permission: [delete] for all datasets requested. [PermissionDeniedError]";
    expect(errorText(refusal, korean)).toBe("권한이 없습니다");
  });

  it("tells a limited member what limits them and who can change it", () => {
    const refusal = "Your access to this team is read only. The team's owner and admins can change that. [PermissionDeniedError]";
    expect(errorText(refusal, korean)).toBe("이 팀에서는 읽기 권한만 있습니다. 팀의 소유자와 관리자가 권한을 바꿀 수 있습니다.");
  });

  it("leaves a message it does not know as the server wrote it", () => {
    expect(errorText("column \"x\" does not exist", korean)).toBe("column \"x\" does not exist");
  });
});
