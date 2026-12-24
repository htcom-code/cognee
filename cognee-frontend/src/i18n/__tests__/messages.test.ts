import en from "../messages/en.json";
import ko from "../messages/ko.json";

type Messages = { [key: string]: string | Messages };

/** Every text by its full key, with the placeholders and tags it uses. */
function placeholders(messages: Messages, path = ""): Record<string, string[]> {
  return Object.assign({}, ...Object.entries(messages).map(([key, value]) => {
    const fullKey = `${path}${key}`;
    if (typeof value !== "string") return placeholders(value, `${fullKey}/`);
    const used = [...value.matchAll(/\{(\w+)[,}]|<(\w+)>/g)].map(([, name, tag]) => name ?? `<${tag}>`);
    return { [fullKey]: [...new Set(used)].sort() };
  }));
}

describe("messages", () => {
  it("have the same keys and placeholders in Korean and English", () => {
    expect(placeholders(ko)).toEqual(placeholders(en));
  });

  it("have a text for every key", () => {
    const texts = JSON.stringify([en, ko]);
    expect(texts).not.toMatch(/:\s*"\s*"/);
  });
});
