const mockSignIn = jest.fn(() => ({ mcp: null as object | null, isLoading: false, isError: false }));
jest.mock("@/app/(app)/settings/elements/useSignInMcp", () => ({ useSignInMcp: () => mockSignIn() }));
jest.mock("@/app/(app)/settings/elements/McpConnect", () => ({ __esModule: true, default: () => <p>sign in at the address</p> }));
const SIGN_IN = { mcp: {}, isLoading: false, isError: false };

jest.mock("@/modules/tenant/TenantProvider", () => ({
  useCogniInstance: () => ({ cogniInstance: null, serviceUrl: "https://t.aws.cognee.ai", apiKey: "key", isInitializing: false }),
}));
jest.mock("@/ui/layout/OsPreferenceContext", () => ({ useOsPreference: () => ({ os: "mac" }) }));

const mockUseDashboardTelemetry = jest.fn();
jest.mock("@/app/(app)/dashboard/hooks/useDashboardTelemetry", () => ({
  useDashboardTelemetry: () => mockUseDashboardTelemetry(),
}));

jest.mock("../ConnectedAgentModal", () => ({
  ConnectedAgentModal: ({ agent, initialTab }: { agent: string; initialTab: string }) => <div data-testid="connected-modal" data-initial-tab={initialTab}>{agent}</div>,
}));
jest.mock("../SetupWizardModal", () => ({
  SetupWizardModal: ({ cfg }: { cfg: { key: string } }) => <div data-testid="wizard-modal">{cfg.key}</div>,
}));

import { MantineProvider } from "@mantine/core";
import { render, screen } from "@testing-library/react";
import { AgentSetupModal } from "../AgentSetupModal";
import type { SetupConnectorCfg } from "@/modules/integrations/types";

function cfg(overrides: Partial<SetupConnectorCfg> = {}): SetupConnectorCfg {
  return {
    key: "claude-code",
    name: "Claude Code",
    cta: "Connect via plugin",
    description: "",
    icon: <span />,
    buildSteps: () => [],
    ...overrides,
  };
}

const CARDS = [cfg(), cfg({ key: "cursor", name: "Cursor", cta: "Connect via MCP" })];

beforeEach(() => {
  mockUseDashboardTelemetry.mockReturnValue({ sessions: [], connections: [] });
});

describe("AgentSetupModal", () => {
  it("renders nothing when activeKey names no card", () => {
    const { container } = render(<AgentSetupModal cards={CARDS} connectedKeys={{}} activeKey="nope" onClose={jest.fn()} />);

    expect(container).toBeEmptyDOMElement();
  });

  it("opens the connected summary for a connected plugin agent", () => {
    render(<AgentSetupModal cards={CARDS} connectedKeys={{ "claude-code": true }} activeKey="claude-code" onClose={jest.fn()} />);

    expect(screen.getByTestId("connected-modal")).toHaveTextContent("claude-code");
    expect(screen.getByTestId("connected-modal")).toHaveAttribute("data-initial-tab", "status");
    expect(screen.queryByTestId("wizard-modal")).not.toBeInTheDocument();
  });

  it("opens the install wizard for a not-yet-connected plugin agent", () => {
    render(<AgentSetupModal cards={CARDS} connectedKeys={{ "claude-code": false }} activeKey="claude-code" onClose={jest.fn()} />);

    expect(screen.getByTestId("wizard-modal")).toBeInTheDocument();
    expect(screen.queryByTestId("connected-modal")).not.toBeInTheDocument();
  });

  it("keeps setup selected when the agent connects while the modal is open", () => {
    const { rerender } = render(<AgentSetupModal cards={CARDS} connectedKeys={{ "claude-code": false }} activeKey="claude-code" onClose={jest.fn()} />);
    rerender(<AgentSetupModal cards={CARDS} connectedKeys={{ "claude-code": true }} activeKey="claude-code" onClose={jest.fn()} />);

    expect(screen.getByTestId("connected-modal")).toHaveAttribute("data-initial-tab", "setup");
  });

  it("always opens the install wizard for a non-plugin (MCP) card, connected or not", () => {
    render(<AgentSetupModal cards={CARDS} connectedKeys={{ cursor: true }} activeKey="cursor" onClose={jest.fn()} />);

    expect(screen.getByTestId("wizard-modal")).toHaveTextContent("cursor");
  });

  describe("where AI tools connect by signing in", () => {
    const N8N = cfg({ key: "n8n", name: "n8n", forAutomation: true });
    const open = (key: string, connected = {}) => render(<MantineProvider><AgentSetupModal cards={[...CARDS, N8N]} connectedKeys={connected} activeKey={key} onClose={jest.fn()} /></MantineProvider>);

    it.each(["claude-code", "cursor"])("explains that in place of the steps of %s", async (key) => {
      mockSignIn.mockReturnValueOnce(SIGN_IN);
      open(key);
      expect(await screen.findByRole("dialog", { name: /^Connect / })).toBeInTheDocument();
      expect(screen.queryByTestId("wizard-modal")).not.toBeInTheDocument();
    });

    it("keeps the summary of a connected plugin, and the steps of an automation", () => {
      mockSignIn.mockReturnValueOnce(SIGN_IN);
      open("claude-code", { "claude-code": true });
      expect(screen.getByTestId("connected-modal")).toBeInTheDocument();
      mockSignIn.mockReturnValueOnce(SIGN_IN);
      open("n8n");
      expect(screen.getByTestId("wizard-modal")).toHaveTextContent("n8n");
    });

    it("shows no steps before it is known", () => {
      mockSignIn.mockReturnValueOnce({ mcp: null, isLoading: true, isError: false });
      open("cursor");
      expect(screen.queryByTestId("wizard-modal")).not.toBeInTheDocument();
    });
  });
});
