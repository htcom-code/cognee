import { fireEvent, render } from "@testing-library/react";
import {
  CLAUDE_DESKTOP_MCP_ENTRY,
  COGNEE_MCP_SPEC,
  COGNEE_MCP_VERSION,
  fillTemplate,
  HERMES_MCP_CONFIG,
  MCP_STDIO_CONFIG,
} from "@/data/prompts";
import { ConfigPreview, CursorConfigPreview, GeminiConfigPreview } from "@/modules/integrations/connectorHelpers";

// A "cognee-mcp" not followed by "@<digit>" is a launcher uvx resolves on its
// own: bare (the machine's cache decides the version) or "@latest" (PyPI
// decides). Either way an upstream release reaches Cloud users without a
// Cloud release.
const UNPINNED = /cognee-mcp(?!@\d)/;

const props = { baseUrl: "https://tenant-1.aws.cognee.ai", apiKey: "ck_test", loading: false };

describe("MCP launcher pin", () => {
  it("names one exact release", () => {
    expect(COGNEE_MCP_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
    expect(COGNEE_MCP_SPEC).toBe(`cognee-mcp@${COGNEE_MCP_VERSION}`);
  });

  it.each([
    ["MCP_STDIO_CONFIG", MCP_STDIO_CONFIG],
    ["HERMES_MCP_CONFIG", HERMES_MCP_CONFIG],
    ["CLAUDE_DESKTOP_MCP_ENTRY", CLAUDE_DESKTOP_MCP_ENTRY],
  ])("%s launches the pinned release", (_name, template) => {
    expect(template).toContain(COGNEE_MCP_SPEC);
    expect(template).not.toMatch(UNPINNED);
  });

  it.each([
    ["Claude Desktop", ConfigPreview, "Copy the highlighted block"],
    ["Cursor", CursorConfigPreview, "Copy the cognee entry"],
    ["Gemini CLI", GeminiConfigPreview, "Copy the full config"],
  ])("the %s preview shows and copies the pinned release", (_name, Preview, copyLabel) => {
    const writeText = jest.fn();
    Object.assign(navigator, { clipboard: { writeText } });

    const { container, getByLabelText } = render(<Preview {...props} />);
    expect(container.textContent).toContain(COGNEE_MCP_SPEC);
    expect(container.textContent).not.toMatch(UNPINNED);

    fireEvent.click(getByLabelText(copyLabel));
    const copied = writeText.mock.calls[0][0];
    expect(copied).toContain(COGNEE_MCP_SPEC);
    expect(copied).not.toMatch(UNPINNED);
  });
});

// Without the scheme the MCP server sends the key as a login token, and a self-hosted API
// answers 401.
describe("API key scheme", () => {
  const cognee = (json: string) => JSON.parse(json).mcpServers.cognee;
  const filled = (template: string) => fillTemplate(template, props.baseUrl, props.apiKey);
  function copyFrom(Preview: typeof ConfigPreview, label: string): string {
    const writeText = jest.fn();
    Object.assign(navigator, { clipboard: { writeText } });
    fireEvent.click(render(<Preview {...props} />).getByLabelText(label));
    return writeText.mock.calls[0][0];
  }
  const env = { COGNEE_BASE_URL: props.baseUrl, COGNEE_API_KEY: "ck_test", COGNEE_API_AUTH_SCHEME: "x-api-key" };
  const args = [COGNEE_MCP_SPEC, "--api-url", props.baseUrl, "--api-token", "ck_test", "--api-auth-scheme", "x-api-key"];

  it("is in the configs that use the environment", () => {
    expect(cognee(filled(MCP_STDIO_CONFIG)).env).toEqual(env);
    expect(cognee(`{"mcpServers": {${copyFrom(CursorConfigPreview, "Copy the cognee entry")}}}`).env).toEqual(env);
    expect(filled(HERMES_MCP_CONFIG)).toContain('COGNEE_API_AUTH_SCHEME: "x-api-key"');
  });

  it("is in the configs that use arguments", () => {
    expect(cognee(`{${filled(CLAUDE_DESKTOP_MCP_ENTRY)}}`).args).toEqual(args);
    expect(cognee(`{${copyFrom(ConfigPreview, "Copy the highlighted block").replace(/,$/, "")}}`).args).toEqual(args);
    expect(cognee(copyFrom(GeminiConfigPreview, "Copy the full config")).args).toEqual(args);
  });
});
