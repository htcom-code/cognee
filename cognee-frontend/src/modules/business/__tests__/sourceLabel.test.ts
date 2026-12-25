import { createTranslator } from "next-intl";
import { sourceLabel, sourceTooltipLabel, UNCATEGORIZED_SOURCE } from "../computeBrainState";
import ko from "@/i18n/messages/ko.json";
import { englishTranslator } from "@/i18n/testing";

const t = englishTranslator("graph");

const SESSION_SET = "session_learnings:researcher:9f3c1a2b-77d0-4e51-9a10-badc0ffee123";

afterEach(() => jest.restoreAllMocks());

describe("sourceLabel", () => {
  it("passes an ordinary source name through untouched", () => {
    expect(sourceLabel("customer-support-tickets", t)).toBe("customer-support-tickets");
  });

  it("translates the name given to content without a source", () => {
    const korean = createTranslator({ locale: "ko", messages: ko, namespace: "graph" });
    expect(sourceLabel(UNCATEGORIZED_SOURCE, t)).toBe("uncategorized");
    expect(sourceLabel(UNCATEGORIZED_SOURCE, korean)).toBe("분류 안 됨");
  });

  it("shortens a session set to base, agent and six characters of id", () => {
    expect(sourceLabel(SESSION_SET, t)).toBe("session learnings · researcher · 9f3c1a");
  });

  it("drops the id segment when the set carries none", () => {
    expect(sourceLabel("agent_trace_feedbacks:researcher", t)).toBe("agent feedback · researcher");
  });
});

describe("sourceTooltipLabel", () => {
  // The rail displays sourceLabel and, before this, labelled its tooltip with
  // sourceLabel too — so hovering repeated what was already on screen and the
  // full identifier was unreachable anywhere in the UI.
  it("keeps the full raw name alongside the shortened label", () => {
    const tooltip = sourceTooltipLabel(SESSION_SET, t);
    expect(tooltip).toContain(sourceLabel(SESSION_SET, t));
    expect(tooltip).toContain(SESSION_SET);
  });

  it("does not repeat a name that was never shortened", () => {
    expect(sourceTooltipLabel("customer-support-tickets", t)).toBe("customer-support-tickets");
  });
});
