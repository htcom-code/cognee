import { useState } from "react";
import { useAnswer } from "../shell/context";
import type { DatasetSharing, ShareChange, ShareProblem, ShareServer } from "./types";

/** Who has a dataset, and the way to change it. After a change the answer of the server is what counts.
    `onClose` is called when the person gave up their own right to share. */
export function useSharing(server: ShareServer, datasetId: string, onClose: () => void) {
  const { answer, retry } = useAnswer(() => server.load(datasetId), datasetId);
  const [saved, setSaved] = useState<DatasetSharing | null>(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<ShareProblem | null>(null);

  async function save(changes: ShareChange[]): Promise<boolean> {
    if (saving || changes.length === 0) return false;
    setSaving(true);
    setProblem(null);
    const result = await server.save(datasetId, changes);
    setSaving(false);
    if (!result.ok) setProblem(result.problem);
    else if (result.sharing) setSaved(result.sharing);
    else onClose();
    return result.ok;
  }

  return {
    sharing: saved ?? (answer?.ok ? answer.sharing : null),
    loadProblem: answer && !answer.ok ? answer.problem : null,
    retry, save, saving, problem,
  };
}
