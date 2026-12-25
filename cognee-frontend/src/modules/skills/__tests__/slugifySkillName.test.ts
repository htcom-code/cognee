import { slugifySkillName } from "../rememberSkill";

describe("slugifySkillName", () => {
  it.each([
    ["Code Review", "code-review"],
    ["  Release: notes (v2)!  ", "release-notes-v2"],
    ["회의록 정리", "회의록-정리"],
    ["PR 리뷰 v2", "pr-리뷰-v2"],
    ["회의 ❤️", "회의"],
  ])("turns %j into %j", (name, slug) => {
    expect(slugifySkillName(name)).toBe(slug);
  });

  it("gives different Korean names different slugs", () => {
    expect(slugifySkillName("회의록")).not.toBe(slugifySkillName("코드 리뷰"));
  });

  it("gives a composed and a decomposed name the same slug", () => {
    expect(slugifySkillName("회의록".normalize("NFD"))).toBe("회의록".normalize("NFC"));
  });

  it.each(["", "   ", "!!!", "❤️", "-_-"])("has no slug for %j", (name) => {
    expect(slugifySkillName(name)).toBe("");
  });
});
