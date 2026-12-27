import type { Backup, BackupAnswer, BackupProblem, Backups, BackupServer, Push } from "@cognee-ui/screens";
import { ask, problemOf, type Asked } from "./ask";

type PushBody = Omit<Push, "problem"> & { problem: "wrong_token" | "not_found" | "rejected" | "no_answer" | "failed" | null };
export type BackupBody = Omit<Backup, "problem" | "push"> & { problem: "interrupted" | "no_space" | "failed" | null; push: PushBody | null };
export type BackupsBody = Omit<Backups, "backups" | "lastPush"> & { backups: BackupBody[]; lastPush: PushBody | null };

const PATH = "/v1/backups";
const FAILURES = { interrupted: "interrupted", no_space: "noSpace", failed: "failed" } as const;
const PUSH_FAILURES = { wrong_token: "wrongToken", not_found: "notFound", rejected: "rejected", no_answer: "noAnswer", failed: "failed" } as const;
const REFUSALS: Record<string, BackupProblem> = {
  backup_running: "running", dataset_busy: "busy", not_supported: "notSupported", address_refused: "addressRefused",
};

const toPush = (push: PushBody | null): Push | null => push && { ...push, problem: push.problem && PUSH_FAILURES[push.problem] };
const toBackup = (body: BackupBody): Backup => ({ ...body, problem: body.problem && FAILURES[body.problem], push: toPush(body.push) });
const toBackups = (body: BackupsBody): Backups => ({ ...body, backups: body.backups.map(toBackup), lastPush: toPush(body.lastPush) });

function read<Body, Value>(answer: Asked<Body>, toValue: (body: Body) => Value): BackupAnswer<Value> {
  if (answer.ok) return { ok: true, value: toValue(answer.body) };
  return { ok: false, problem: (answer.code && REFUSALS[answer.code]) || problemOf(answer.status, { 403: "notAllowed" }) };
}

export const backupServer: BackupServer = {
  load: async () => read(await ask<BackupsBody>("GET", PATH), toBackups),
  start: async () => read(await ask<BackupBody>("POST", PATH), toBackup),
  // Without a token in the request the server keeps the one it has.
  saveRemote: async (address, token) => read(await ask<BackupsBody>("PUT", `${PATH}/settings`, { address, token }), toBackups),
};
