import { notifications } from "@mantine/notifications";
import { errorText } from "@/i18n/errorText";
import type { Translator } from "@/i18n/types";

/** A failed action, with the server's own reason in the reader's language. */
export function notifyError(title: string, error: unknown, t: Translator<"errors">): void {
  notifications.show({ title, message: errorText(error instanceof Error ? error.message : String(error), t), color: "red" });
}
