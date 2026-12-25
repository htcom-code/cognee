import type { CogneeInstance } from "@/modules/instances/types";
import pollDatasetStatus, { DatasetProcessingError } from "../pollDatasetStatus";

jest.mock("@/utils/monitoring", () => ({ captureException: jest.fn() }));

function instanceAnswering(answers: Record<string, () => Response>): CogneeInstance {
  return {
    fetch: jest.fn(async (path: string) => {
      const [, answer] = Object.entries(answers).find(([start]) => path.startsWith(start))!;
      return answer();
    }),
  } as unknown as CogneeInstance;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const errored = () => json({ "ds-1": "DATASET_PROCESSING_ERRORED" });
const quick = { intervalMs: 1, initialDelayMs: 0, staleConfirmAttempts: 1 };

describe("pollDatasetStatus, when the build failed", () => {
  it("rejects with the reason the server recorded", async () => {
    const instance = instanceAnswering({
      "/v1/datasets/status/memory": () => json({ "ds-1": { state: "extraction_failed", error_message: "The model ran out of room." } }),
      "/v1/datasets/status": errored,
    });

    const failure = await pollDatasetStatus("ds-1", instance, quick).catch((error) => error);

    expect(failure).toBeInstanceOf(DatasetProcessingError);
    expect(failure.message).toBe("The model ran out of room.");
    expect(instance.fetch).toHaveBeenCalledWith("/v1/datasets/status/memory?dataset=ds-1");
  });

  it.each([
    ["has none", () => json({ "ds-1": { state: "extraction_failed", error_message: null } })],
    ["cannot be read", () => json({ detail: "no" }, 403)],
  ])("names the status when the reason %s", async (_case, memory) => {
    const instance = instanceAnswering({ "/v1/datasets/status/memory": memory, "/v1/datasets/status": errored });

    const failure = await pollDatasetStatus("ds-1", instance, quick).catch((error) => error);

    expect(failure.message).toBe("Dataset ds-1 processing ended with status: DATASET_PROCESSING_ERRORED");
  });
});
