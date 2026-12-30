import { GRAPH_LOOKS, type GraphLook } from "@cognee-ui/screens";

const LOOK_KEY = "cognee_graph_look";

export const readGraphLook = (): GraphLook =>
  GRAPH_LOOKS.find((one) => one === localStorage.getItem(LOOK_KEY)) ?? "most";

export const saveGraphLook = (look: GraphLook): void => localStorage.setItem(LOOK_KEY, look);
