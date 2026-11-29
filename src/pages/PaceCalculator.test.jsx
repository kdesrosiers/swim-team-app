import { render, screen, fireEvent, act } from "@testing-library/react";
import PaceCalculator from "./PaceCalculator";

// CRA's Jest can't resolve react-router-dom v7's package "exports", so stub Link.
jest.mock(
  "react-router-dom",
  () => ({ Link: ({ to, children }) => <a href={to}>{children}</a> }),
  { virtual: true }
);
// Plain function (not jest.fn) because CRA's resetMocks clears jest.fn implementations.
jest.mock("../api/swimmers", () => ({ listSwimmers: () => Promise.resolve([]) }));

const renderPage = () => render(<PaceCalculator />);

beforeEach(() => window.localStorage.clear());

test("pace tab solves the default 500 in 5:45.00", () => {
  renderPage();
  expect(screen.getAllByText("1:09.00").length).toBeGreaterThan(0);
  expect(screen.getByText("17.25")).toBeInTheDocument();
});

test("send-offs tab builds a Practice Builder line", () => {
  renderPage();
  fireEvent.click(screen.getByRole("tab", { name: "Send-offs" }));
  expect(screen.getByText("10 x 125 @ 1:40 / 1:45 / 1:50 / 2:00")).toBeInTheDocument();
});

test("invalid time shows a dash, not NaN", () => {
  renderPage();
  fireEvent.change(screen.getByPlaceholderText("5:45.00"), { target: { value: "abc" } });
  expect(screen.queryByText(/NaN/)).toBeNull();
  expect(screen.getByText("—")).toBeInTheDocument();
});

test("zone button switches to send-offs with that pace", () => {
  renderPage();
  fireEvent.click(screen.getByRole("tab", { name: "Training Zones" }));
  fireEvent.change(screen.getByPlaceholderText("4:40.0"), { target: { value: "4:40.0" } });
  fireEvent.change(screen.getByPlaceholderText("2:12.0"), { target: { value: "2:12.0" } });
  fireEvent.click(screen.getAllByRole("button", { name: "Build send-offs" })[1]); // Z2
  expect(screen.getByRole("tab", { name: "Send-offs" })).toHaveAttribute("aria-selected", "true");
  expect(screen.getByDisplayValue("1:32.50")).toBeInTheDocument();
});

test("remembers the course and tab", async () => {
  const { unmount } = renderPage();
  fireEvent.click(screen.getByRole("button", { name: "LCM" }));
  fireEvent.click(screen.getByRole("tab", { name: "Race Splits" }));
  await act(async () => {}); // let the lazy roster fetch settle
  unmount();
  renderPage();
  await act(async () => {});
  expect(screen.getByRole("tab", { name: "Race Splits" })).toHaveAttribute("aria-selected", "true");
  expect(screen.getByRole("button", { name: "LCM" })).toHaveAttribute("aria-pressed", "true");
});
