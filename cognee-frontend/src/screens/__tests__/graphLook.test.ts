/** @jest-environment jsdom */
import { readGraphLook, saveGraphLook } from "../graphLook";

it("keeps the chosen view of the graph, and begins with the most connected things", () => {
  expect(readGraphLook()).toBe("most");
  saveGraphLook("groups");
  expect(readGraphLook()).toBe("groups");
  localStorage.setItem("cognee_graph_look", "no longer there");
  expect(readGraphLook()).toBe("most");
});
