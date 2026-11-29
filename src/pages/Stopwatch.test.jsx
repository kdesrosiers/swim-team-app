import { render, screen, fireEvent, act } from "@testing-library/react";
import Stopwatch from "./Stopwatch";

// CRA's Jest can't resolve react-router-dom v7's package "exports", so stub Link.
jest.mock(
  "react-router-dom",
  () => ({ Link: ({ to, children }) => <a href={to}>{children}</a> }),
  { virtual: true }
);
// Plain functions (not jest.fn) because CRA's resetMocks clears jest.fn implementations.
jest.mock("../api/swimmers", () => ({
  listSwimmers: () => Promise.resolve([]),
  listRosterGroups: () => Promise.resolve([]),
}));

let perf = 0;
beforeEach(() => {
  window.localStorage.clear();
  perf = 1000;
  jest.spyOn(performance, "now").mockImplementation(() => perf);
});
afterEach(() => jest.restoreAllMocks());

// fireEvent's timeStamp isn't on the performance clock, so the page falls back to performance.now().
const tap = (el) => fireEvent.pointerDown(el, { pointerType: "touch", button: 0 });
// Move the mocked clock forward, then wait a real frame so the rAF loop repaints.
const advance = async (ms) => {
  perf += ms;
  await act(() => new Promise((r) => setTimeout(r, 80)));
};

async function renderPage() {
  render(<Stopwatch />);
  await act(async () => {}); // flush roster/group promises
}

test("setup shows the summary and an invalid gap warning", async () => {
  await renderPage();
  expect(screen.getByText(/last swimmer leaves at/)).toHaveTextContent("12 timers · last swimmer leaves at 0:20");
  fireEvent.change(screen.getByLabelText("Custom seconds between heats"), { target: { value: "abc" } });
  expect(screen.getByRole("alert")).toHaveTextContent(/Using 0 seconds/);
  fireEvent.change(screen.getByLabelText("Custom seconds between heats"), { target: { value: ":15" } });
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByText(/last swimmer leaves at/)).toHaveTextContent("0:30");
});

test("waiting and done tiles ignore taps; undo puts a swimmer back to running", async () => {
  await renderPage();
  fireEvent.click(screen.getByRole("button", { name: "Go to timer" }));
  tap(screen.getByRole("button", { name: "Start" }));

  await advance(5000); // heat 1 running, heat 2 leaves at 10s
  const waiting = screen.getByTestId("tile-1-2");
  expect(waiting).toHaveAttribute("data-status", "waiting");
  tap(waiting);
  expect(screen.getByTestId("tile-1-2")).toHaveAttribute("data-status", "waiting");

  await advance(25_000); // 30s after Start
  tap(screen.getByTestId("tile-1-1"));
  const done = screen.getByTestId("tile-1-1");
  expect(done).toHaveAttribute("data-status", "done");
  expect(done).toHaveTextContent("30.00");

  await advance(500);
  tap(done); // a second tap must not overwrite the time
  expect(screen.getByTestId("tile-1-1")).toHaveTextContent("30.00");

  fireEvent.click(screen.getByRole("button", { name: "Undo last stop" }));
  expect(screen.getByTestId("tile-1-1")).toHaveAttribute("data-status", "running");
});

test("a saved session restores mid-run", async () => {
  const epoch = Date.now();
  window.localStorage.setItem(
    "stopwatch.session.v1",
    JSON.stringify({
      v: 1,
      phase: "running",
      config: { lanes: 1, heats: 1, gapInput: "10", mode: "heat", splits: false, beep: false, wakeLock: false, label: "" },
      assignments: {},
      t0Epoch: epoch - 20_000,
      stopsRel: { "1-1": 18_250 },
      splitsRel: {},
      undoStack: ["1-1"],
    })
  );
  await renderPage();
  expect(screen.getByTestId("tile-1-1")).toHaveTextContent("18.25");
  expect(screen.getByText("All swimmers finished")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Results" }));
  expect(screen.getByText("1 / 1")).toBeInTheDocument();
});

test("reset needs a second tap", async () => {
  await renderPage();
  fireEvent.click(screen.getByRole("button", { name: "Go to timer" }));
  tap(screen.getByRole("button", { name: "Start" }));
  fireEvent.click(screen.getByRole("button", { name: "Reset" }));
  expect(screen.queryByRole("button", { name: "Start" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Tap again to reset" }));
  expect(screen.getByRole("button", { name: "Start" })).toBeInTheDocument();
});
