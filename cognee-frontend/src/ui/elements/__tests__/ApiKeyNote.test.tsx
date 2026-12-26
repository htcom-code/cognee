jest.mock("@/app/(app)/settings/elements/useSignInMcp", () => ({ useSignInMcp: () => ({ mcp: null, isLoading: false, isError: false }) }));
const mockInstance = jest.fn();
jest.mock("@/modules/tenant/TenantProvider", () => ({ useCogniInstance: () => mockInstance() }));
const mockIsCloud = jest.fn();
jest.mock("@/utils", () => ({ isCloudEnvironment: () => mockIsCloud() }));
jest.mock("next/navigation", () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock("@/ui/layout/OsPreferenceContext", () => ({ useOsPreference: () => ({ os: "mac" }) }));
jest.mock("@/app/(app)/dashboard/hooks/useDashboardTelemetry", () => ({
  useDashboardTelemetry: () => ({ sessions: [], connections: [] }),
}));

import { render, screen } from "@testing-library/react";
import { AgentSetupModal } from "../AgentSetupModal";
import type { SetupConnectorCfg } from "@/modules/integrations/types";

const buildSteps = jest.fn((_url: string, apiKey: string, loading: boolean) => [
  { title: "Configure", description: "", code: apiKey, loading },
]);
const CARD: SetupConnectorCfg = { key: "cursor", name: "Cursor", cta: "", description: "", icon: <span />, buildSteps };

function open(apiKey: string, cloud: boolean) {
  mockInstance.mockReturnValue({ cogniInstance: null, serviceUrl: "https://cognee.example.com", apiKey, isInitializing: false });
  mockIsCloud.mockReturnValue(cloud);
  render(<AgentSetupModal cards={[CARD]} connectedKeys={{}} activeKey="cursor" onClose={jest.fn()} />);
  return buildSteps.mock.lastCall?.slice(1, 3);
}

it("lets a self-hosted server's steps be copied, and says where the key comes from", () => {
  expect(open("", false)).toEqual(["your-api-key", false]);

  expect(screen.getByRole("link", { name: "API Keys" })).toHaveAttribute("href", "/api-keys");
});

it("still waits for the key that Cognee Cloud fills in", () => {
  expect(open("", true)).toEqual(["your-api-key", true]);

  expect(screen.queryByRole("link", { name: "API Keys" })).not.toBeInTheDocument();
});

it("says nothing when the key is filled in", () => {
  expect(open("key", true)).toEqual(["key", false]);

  expect(screen.queryByRole("link", { name: "API Keys" })).not.toBeInTheDocument();
});
