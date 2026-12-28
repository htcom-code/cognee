import type { DocumentPage } from "../datasets/work";

/** What guides the making of a graph: models of entity types, prompts and ontologies. They belong to the person who made them. */

export type PropertyKind = "text" | "number" | "yesNo" | "date" | "oneOf";
/** `values` only for one of a few. Every entity has a name without being told. */
export interface Property { id: string; name: string; kind: PropertyKind; values: string[] }
export interface Relation { id: string; name: string; to: string; many: boolean }
/** `to` of a relation is the id of a type of the same model. */
export interface EntityType { id: string; name: string; note: string; properties: Property[]; relations: Relation[] }
export interface GraphModel { id: string; name: string; types: EntityType[]; datasets: string[] }

/** `datasets` are the names of those that are built with it. `changedAt` is null for one from before the time was kept. */
export interface MethodLine { id: string; name: string; datasets: string[]; changedAt: string | null }
export interface OwnMethods {
  models: (MethodLine & { types: string[] })[];
  prompts: (MethodLine & { text: string })[];
  ontologies: (MethodLine & { file: string; bytes: number; note: string; address: string })[];
}

/** `notReadable` is about the file of an ontology, and `noText` about documents in which no text was found, such as a scanned PDF. */
export type MethodsProblem = "notAllowed" | "nameTaken" | "gone" | "wrongKind" | "notReadable" | "noText" | "modelFails" | "offline" | "unknown";
export type MethodsAnswer<Value> = { ok: true; value: Value } | { ok: false; problem: MethodsProblem };

export interface MethodsServer {
  list(): Promise<MethodsAnswer<OwnMethods>>;
  model(id: string): Promise<MethodsAnswer<GraphModel>>;
  /** Without an id it is a new one. Datasets that are built with it are outdated until their next build. */
  saveModel(model: { id: string | null; name: string; types: EntityType[] }): Promise<MethodsAnswer<GraphModel>>;
  savePrompt(prompt: { id: string | null; name: string; text: string }): Promise<MethodsAnswer<OwnMethods>>;
  addOntology(ontology: { name: string; note: string; file: File }): Promise<MethodsAnswer<OwnMethods>>;
  /** Datasets that were built with it go on by themselves, without one. */
  remove(kind: keyof OwnMethods, id: string): Promise<MethodsAnswer<OwnMethods>>;
  datasets(): Promise<MethodsAnswer<{ id: string; name: string }[]>>;
  /** The newest first. */
  documents(datasetId: string, which: { find: string; after: string | null }): Promise<MethodsAnswer<DocumentPage>>;
  /** Asks the language model which types are in these documents. Saves nothing. */
  proposeTypes(datasetId: string, documentIds: string[]): Promise<MethodsAnswer<EntityType[]>>;
  /** Asks the language model for a prompt that fits the model. Saves nothing. */
  proposePrompt(modelId: string): Promise<MethodsAnswer<string>>;
}

export const ONTOLOGY_KINDS = [".owl", ".rdf", ".xml", ".ttl", ".n3", ".jsonld", ".nt", ".nq", ".trig"];

/** How documents are cut and how much a search gives back. Of the person, for all their datasets. */
export interface Extraction { chunkSize: number; chunksPerBatch: number; results: number; references: boolean }
export interface ExtractionServer {
  /** `mayAdd`: whether the person adds documents anywhere. Without that only the part about searching is theirs to set. */
  read(): Promise<MethodsAnswer<{ values: Extraction; mayAdd: boolean }>>;
  save(values: Extraction): Promise<MethodsAnswer<Extraction>>;
}
export const USUAL: Extraction = { chunkSize: 4096, chunksPerBatch: 5000, results: 15, references: true };
