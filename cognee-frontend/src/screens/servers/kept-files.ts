/**
 * Files that were chosen for a dataset and have not arrived, in the IndexedDB of this browser.
 * They have no end: they go when they arrive, or when the person drops them, deletes the dataset or signs out.
 */

interface Row { id: number; account: string; team: string; datasetId: string; file: File }
export type KeptFile = Pick<Row, "id" | "file">;
export interface Kept { datasetId: string; names: string[]; sending: boolean }

const STORE = "files";
const OF_ACCOUNT = "account";
const OF_DATASET = "dataset";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("cognee-kept-files", 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore(STORE, { keyPath: "id", autoIncrement: true });
      store.createIndex(OF_ACCOUNT, "account");
      store.createIndex(OF_DATASET, ["account", "team", "datasetId"]);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** Everything that `work` asks for happens, or nothing of it. */
async function change<Value>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<Value>[]): Promise<Value[]> {
  const database = await open();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(STORE, mode);
      const asked = work(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(asked.map(({ result }) => result));
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

async function remove(index: string, key: IDBValidKey): Promise<void> {
  const [ids] = await change("readonly", (store) => [store.index(index).getAllKeys(key)]);
  await change("readwrite", (store) => ids.map((id) => store.delete(id)));
}

/** A window that is closed lets go of its locks. Browsers have them on a secure address only. */
export const canKeep = () => typeof indexedDB !== "undefined" && typeof navigator !== "undefined" && navigator.locks !== undefined;

export type KeptFiles = ReturnType<typeof keptFiles>;

/** What one account has kept for one team. */
export function keptFiles(account: string, team: string) {
  const lockOf = (datasetId: string) => JSON.stringify(["cognee-kept-files", account, team, datasetId]);
  const drop = (datasetId: string) => remove(OF_DATASET, [account, team, datasetId]);
  async function list(): Promise<Kept[]> {
    const [rows] = await change<Row[]>("readonly", (store) => [store.index(OF_ACCOUNT).getAll(account)]);
    const { held = [] } = await navigator.locks.query();
    const names = new Map<string, string[]>();
    for (const { datasetId, file } of rows.filter((row) => row.team === team)) names.set(datasetId, [...(names.get(datasetId) ?? []), file.name]);
    return [...names].map(([datasetId, those]) => ({ datasetId, names: those, sending: held.some(({ name }) => name === lockOf(datasetId)) }));
  }
  return {
    list,
    drop,
    /** Of datasets that are gone. One that somebody sends to right now may be newer than the list of them. */
    async dropOthers(datasetIds: string[]): Promise<void> {
      for (const { datasetId, sending } of await list()) if (!sending && !datasetIds.includes(datasetId)) await drop(datasetId);
    },
    /** In the order they were chosen. */
    async put(datasetId: string, files: File[]): Promise<KeptFile[]> {
      const ids = await change("readwrite", (store) => files.map((file) => store.add({ account, team, datasetId, file })));
      return files.map((file, index) => ({ id: Number(ids[index]), file }));
    },
    async of(datasetId: string): Promise<KeptFile[]> {
      const [rows] = await change<Row[]>("readonly", (store) => [store.index(OF_DATASET).getAll([account, team, datasetId])]);
      return rows;
    },
    async forget(files: KeptFile[]): Promise<void> {
      await change("readwrite", (store) => files.map(({ id }) => store.delete(id)));
    },
    /** Several windows may add to a dataset at the same time. What is left is sent by one alone. */
    async whileSending<Value>(datasetId: string, how: "adding" | "leftOver", work: () => Promise<Value>): Promise<Value> {
      return await navigator.locks.request(lockOf(datasetId), { mode: how === "adding" ? "shared" : "exclusive" }, work);
    },
  };
}

/** For the way out: nobody else at this browser finds the documents of the account. */
export const dropAllOf = (account: string) => remove(OF_ACCOUNT, account);
