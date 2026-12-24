import type { Translator } from "@/i18n/types";
import type en from "@/i18n/messages/en.json";
import { notifications } from "@mantine/notifications";
import { captureException } from "@/utils/monitoring";

/** What is being chosen, by its key in the messages: "Prompt", "Ontology", ... */
export type AssignmentLabel = keyof typeof en["dataset"]["choices"]["names"];

interface AssignmentSave {
  t: Translator<"dataset">;
  label: AssignmentLabel;
  /** The choice as the toast shows it. */
  choice: string;
  datasetId: string;
  datasetName: string;
  save: () => Promise<void>;
  /** Runs once the choice is stored, e.g. to flag the graph as outdated. */
  onSaved: () => void;
  /** Undoes this choice on failure. Whoever supplies it decides what to show and must ignore a save that a newer choice has superseded (useAssignmentChoice does). */
  restore: () => void;
}

/**
 * Stores a dataset's graph model, prompt or ontology choice behind a selection
 * that is already showing. The "updated" toast and `onSaved` wait for the save.
 * A failed save calls `restore` and says so: storing needs the current
 * configuration to be read first, and when that read fails nothing is written,
 * so the choice would otherwise look kept and be gone on the next load. A save
 * that times out is ambiguous (the pod may have stored it), so the message does
 * not claim the old value is still there. Always resolves.
 */
export async function saveAssignment({ t, label, choice, datasetId, datasetName, save, onSaved, restore }: AssignmentSave): Promise<void> {
  const name = t(`choices.names.${label}`);
  try {
    await save();
  } catch (err) {
    captureException(err, { context: "dataset-detail.save-assignment", datasetId, label });
    restore();
    notifications.show({
      title: t("choices.notConfirmed", { choice: name }),
      message: t("choices.notConfirmedNote", { choice: name.toLowerCase(), dataset: datasetName }),
      color: "red",
    });
    return;
  }
  onSaved();
  notifications.show({ title: t("choices.updated", { choice: name }), message: t("choices.updatedNote", { dataset: datasetName, value: choice }), color: "green", autoClose: 4000 });
}
