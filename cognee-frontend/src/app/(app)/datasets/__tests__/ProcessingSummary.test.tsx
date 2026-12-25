import { fireEvent, render, screen } from "@testing-library/react";
import ProcessingSummary from "../partials/ProcessingSummary";
import DocumentList from "../partials/DocumentList";

test("shows partial completion after a failed run without claiming all remaining items failed", () => {
  const refresh = jest.fn();
  render(<ProcessingSummary data={{ total: 164, completed: 162, pending: 2, items: [] }} running={false} failed error={false} onRefresh={refresh} />);
  expect(screen.getByText("162 of 164 ready to search")).toBeInTheDocument();
  expect(screen.getByText(/2 remaining · Last processing run failed/)).toBeInTheDocument();
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "162");
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  expect(refresh).toHaveBeenCalledTimes(1);
});

test("an unavailable count is not shown as zero or complete", () => {
  render(<ProcessingSummary running={false} failed={false} error onRefresh={jest.fn()} />);
  expect(screen.getByText("Processing progress unavailable")).toBeInTheDocument();
  expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
});

test("shows stored completion per document, leaving unknown items unclassified", () => {
  render(<DocumentList docs={[{ id: "1", name: "ready.txt", completed: true }, { id: "2", name: "pending.txt", completed: false }, { id: "3", name: "unknown.txt" }]} onDelete={jest.fn()} />);
  expect(screen.getAllByText("Ready")).toHaveLength(1);
  expect(screen.getAllByText("Not ready")).toHaveLength(1);
});

test("says why the last run failed when the server recorded a reason", () => {
  const cause = "GraphExtractionAnswerTooLongError: The answer of model m did not fit while extracting the graph of document 'handbook'. Its last try ended for length.";
  const { rerender } = render(<ProcessingSummary data={{ total: 1, completed: 0, pending: 1, items: [] }} running={false} failed failureCause={cause} error={false} onRefresh={jest.fn()} />);
  expect(screen.getByRole("alert")).toHaveTextContent("The answer of the model m was cut off for length while building the graph of the document handbook");

  // A new run is on its way: the old reason no longer describes the dataset.
  rerender(<ProcessingSummary data={{ total: 1, completed: 0, pending: 1, items: [] }} running failed failureCause={cause} error={false} onRefresh={jest.fn()} />);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});
