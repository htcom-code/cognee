import type { BusinessGraphNode } from "./types";
import { isStructuredRow, structuredRowLabel } from "./structuredRow";
import type { Translator } from "@/i18n/types";
import { UNTYPED_BUCKET } from "@/modules/business/colorEncoding";

const STRUCTURED_TYPES: Readonly<Record<string, string>> = {
  DltRow: "Row",
  TableRow: "Row",
  SchemaTable: "Table",
  SchemaRelationship: "Table relationship",
  DatabaseSchema: "Database schema",
  TableType: "Table type",
  ColumnValue: "Column value",
  DltColumn: "Column value",
};

export function structuredTypeName(node: BusinessGraphNode): string | undefined {
  return node.type && Object.hasOwn(STRUCTURED_TYPES, node.type)
    ? STRUCTURED_TYPES[node.type]
    : undefined;
}

// Unlike codeGraph.ts, which derives its short name at render time, a row's
// label is written onto `name` here: its raw name is a truncated schema header
// ("Table: people Columns: ..."), identical for every row of a table, so
// search, tooltips and path narration would otherwise show N indistinguishable
// rows. The wire name is kept in `originalName` and nothing matches on it.
//
// Structured ingestion already creates a graph without LLM entities. Use the
// canvas's entity layer for those records too, retaining their original types
// and properties for the inspector and leaving the cached API payload intact.
const TYPE_TEXTS = {
  Row: "types.row",
  Table: "types.table",
  "Table relationship": "types.tableRelationship",
  "Database schema": "types.databaseSchema",
  "Table type": "types.tableType",
  "Column value": "types.columnValue",
  Entity: "types.entity",
  [UNTYPED_BUCKET]: "types.other",
} as const;

/** A type as shown. Type names are keys everywhere else; only the ones this app gives are translated. */
export function typeLabel(name: string, t: Translator<"graph">): string {
  return Object.hasOwn(TYPE_TEXTS, name) ? t(TYPE_TEXTS[name as keyof typeof TYPE_TEXTS]) : name;
}

export function normalizeStructuredNodes(nodes: BusinessGraphNode[], t: Translator<"graph">): BusinessGraphNode[] {
  return nodes.map((node) => {
    if (!structuredTypeName(node)) return node;
    return {
      ...node,
      stage: "entity",
      ...(isStructuredRow(node) ? {
        name: structuredRowLabel(node, t),
        originalName: node.originalName ?? node.name,
      } : {}),
    };
  });
}
