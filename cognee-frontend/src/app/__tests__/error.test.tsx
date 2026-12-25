import { render, screen } from "@testing-library/react";
import ErrorPage from "../error";

// Mantine's stylesheet makes the body behind this page white, and the text is light.
it("brings its own dark background for its light text", () => {
  render(<ErrorPage error={new Error("x")} reset={jest.fn()} />);

  expect(screen.getByRole("heading", { name: "Something went wrong" }).parentElement).toHaveStyle({ background: "#111111" });
});
