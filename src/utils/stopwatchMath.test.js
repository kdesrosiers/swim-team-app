import {
  DEFAULT_CONFIG,
  offsetSeconds,
  parseGap,
  buildSlots,
  slotStatus,
  swimmerTime,
  countdownSeconds,
  statusLine,
  formatRunning,
  formatFinal,
  formatOffset,
  formatGap,
  setupSummary,
  initialSession,
  sessionReducer,
  serializeSession,
  deserializeSession,
  resyncDelta,
  computeResults,
  sortResults,
  resultStats,
  resultsToCsv,
  resultsToText,
  fillAssignments,
} from "./stopwatchMath";

const cfg = (patch) => ({ ...DEFAULT_CONFIG, lanes: 4, heats: 3, gapInput: "10", ...patch });
const running = (config, t0 = 1000) =>
  sessionReducer(sessionReducer(initialSession(config), { type: "GO_TO_TIMER" }), { type: "START", t0, t0Epoch: 5_000_000 });

describe("offsetSeconds", () => {
  test("heat mode: 4 lanes × 3 heats @ 10 → H1 0, H2 10, H3 20 in every lane", () => {
    for (let lane = 1; lane <= 4; lane++) {
      expect([1, 2, 3].map((h) => offsetSeconds(lane, h, { lanes: 4, gap: 10, mode: "heat" }))).toEqual([0, 10, 20]);
    }
  });

  test("heat is the default mode", () => {
    expect(offsetSeconds(3, 2, { lanes: 4, gap: 10 })).toBe(10);
  });

  test("single mode: L1H1 0, L2H1 10 … L4H1 30, L1H2 40 … L4H3 110", () => {
    const o = (lane, heat) => offsetSeconds(lane, heat, { lanes: 4, gap: 10, mode: "single" });
    expect([o(1, 1), o(2, 1), o(3, 1), o(4, 1), o(1, 2)]).toEqual([0, 10, 20, 30, 40]);
    expect(o(4, 3)).toBe(110);
    const all = buildSlots(cfg({ mode: "single" })).map((s) => s.offsetSec).sort((a, b) => a - b);
    expect(all).toEqual([0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110]);
  });
});

describe("parseGap", () => {
  test.each([
    ["10", 10],
    [":10", 10],
    ["7.5", 7.5],
    [":07.5", 7.5],
    ["1:05", 65],
    ["  15 ", 15],
    ["0", 0],
  ])("%p → %p seconds", (input, seconds) => {
    expect(parseGap(input)).toEqual({ seconds, warning: null });
  });

  test.each(["", "   ", "abc", "-5", "1:75", "10s", "1:2:3", ":"])("%p falls back to 0 with a warning", (input) => {
    const r = parseGap(input);
    expect(r.seconds).toBe(0);
    expect(r.warning).toMatch(/0 seconds/);
  });

  test("an invalid gap makes every heat leave together", () => {
    expect(buildSlots(cfg({ gapInput: "oops" })).every((s) => s.offsetMs === 0)).toBe(true);
  });
});

describe("timing", () => {
  test("t0 1000ms, Lane 2 Heat 2 (offset 10s), stop at 44410ms → 33.41", () => {
    const slot = buildSlots(cfg()).find((s) => s.lane === 2 && s.heat === 2);
    expect(slot.offsetMs).toBe(10_000);
    expect(formatFinal(swimmerTime(44_410, 1000, slot.offsetMs))).toBe("33.41");
  });

  test("slotStatus covers ready / waiting / running / done", () => {
    expect(slotStatus(5000, null, 0, undefined)).toBe("ready");
    expect(slotStatus(5000, 1000, 10_000, undefined)).toBe("waiting");
    expect(slotStatus(11_000, 1000, 10_000, undefined)).toBe("running");
    expect(slotStatus(20_000, 1000, 10_000, 15_000)).toBe("done");
  });

  test("countdown rounds up to whole seconds", () => {
    expect(countdownSeconds(3_100, 1000, 10_000)).toBe(8); // 7.9s left → 8
    expect(countdownSeconds(4_000, 1000, 10_000)).toBe(7);
  });
});

describe("formatting", () => {
  test("running time in tenths, truncated", () => {
    expect(formatRunning(34_567)).toBe("34.5");
    expect(formatRunning(62_499)).toBe("1:02.4");
    expect(formatRunning(0)).toBe("0.0");
  });
  test("final time in hundredths, truncated", () => {
    expect(formatFinal(29_879)).toBe("29.87");
    expect(formatFinal(62_410)).toBe("1:02.41");
    expect(formatFinal(5_050)).toBe("5.05");
  });
  test("offsets as m:ss", () => {
    expect(formatOffset(0)).toBe("0:00");
    expect(formatOffset(10)).toBe("0:10");
    expect(formatOffset(110)).toBe("1:50");
    expect(formatOffset(7.5)).toBe("0:07.5");
    expect(formatGap(10)).toBe(":10");
  });
  test("setup summary", () => {
    expect(setupSummary(buildSlots(cfg()))).toEqual({ timers: 12, lastOffsetSec: 20 });
  });
});

describe("statusLine", () => {
  const slots = buildSlots(cfg());
  test("heat mode names the next heat", () => {
    expect(statusLine(4000, 1000, slots, {}, "heat")).toBe("Heat 2 goes in 7s");
  });
  test("single mode names the next lane and heat", () => {
    const single = buildSlots(cfg({ mode: "single" }));
    expect(statusLine(7000, 1000, single, {}, "single")).toBe("Next: Lane 2, heat 1 goes in 4s");
  });
  test("everyone off, then all finished", () => {
    expect(statusLine(30_000, 1000, slots, { "1-1": 25_000 }, "heat")).toBe("Everyone is off · 11 still swimming");
    const stops = Object.fromEntries(slots.map((s) => [s.key, 40_000]));
    expect(statusLine(50_000, 1000, slots, stops, "heat")).toBe("All swimmers finished");
  });
});

describe("sessionReducer", () => {
  test("tapping a waiting tile changes nothing", () => {
    const s = running(cfg());
    expect(sessionReducer(s, { type: "STOP", key: "1-2", now: 5000 })).toBe(s); // heat 2 leaves at 11000
  });

  test("tapping a done tile changes nothing (no double-tap overwrite)", () => {
    const s1 = sessionReducer(running(cfg()), { type: "STOP", key: "1-1", now: 30_000 });
    const s2 = sessionReducer(s1, { type: "STOP", key: "1-1", now: 30_200 });
    expect(s2).toBe(s1);
    expect(s2.stops["1-1"]).toBe(30_000);
  });

  test("tapping before Start changes nothing", () => {
    const s = sessionReducer(initialSession(cfg()), { type: "GO_TO_TIMER" });
    expect(sessionReducer(s, { type: "STOP", key: "1-1", now: 5000 })).toBe(s);
  });

  test("undo after a stop returns that tile to running", () => {
    const s1 = sessionReducer(running(cfg()), { type: "STOP", key: "2-2", now: 44_410 });
    expect(slotStatus(45_000, s1.t0, 10_000, s1.stops["2-2"])).toBe("done");
    const s2 = sessionReducer(s1, { type: "UNDO" });
    expect(s2.stops["2-2"]).toBeUndefined();
    expect(s2.undoStack).toEqual([]);
    expect(slotStatus(45_000, s2.t0, 10_000, s2.stops["2-2"])).toBe("running");
  });

  test("undo pops in reverse order", () => {
    let s = running(cfg());
    s = sessionReducer(s, { type: "STOP", key: "1-1", now: 30_000 });
    s = sessionReducer(s, { type: "STOP", key: "2-1", now: 31_000 });
    s = sessionReducer(s, { type: "UNDO" });
    expect(Object.keys(s.stops)).toEqual(["1-1"]);
  });

  test("stop all stops only running tiles", () => {
    const s = sessionReducer(running(cfg()), { type: "STOP_ALL", now: 15_000 }); // heats 1+2 running, heat 3 waiting
    expect(Object.keys(s.stops).sort()).toEqual(["1-1", "1-2", "2-1", "2-2", "3-1", "3-2", "4-1", "4-2"]);
  });

  test("splits only record when enabled and running", () => {
    const off = sessionReducer(running(cfg()), { type: "SPLIT", key: "1-1", now: 15_000 });
    expect(off.splits).toEqual({});
    const on = sessionReducer(running(cfg({ splits: true })), { type: "SPLIT", key: "1-1", now: 15_000 });
    expect(on.splits["1-1"]).toEqual([15_000]);
    expect(sessionReducer(on, { type: "SPLIT", key: "1-3", now: 15_000 })).toBe(on); // waiting
  });

  test("run again keeps the setup and clears times", () => {
    let s = sessionReducer(running(cfg({ label: "50 Free" })), { type: "STOP", key: "1-1", now: 30_000 });
    s = sessionReducer(sessionReducer(s, { type: "SHOW_RESULTS" }), { type: "RUN_AGAIN" });
    expect(s.phase).toBe("running");
    expect(s.config.label).toBe("50 Free");
    expect(s.t0).toBeNull();
    expect(s.stops).toEqual({});
  });
});

describe("persistence", () => {
  test("restoring a saved session mid-run shows the correct elapsed times", () => {
    // Page 1: started at perf 1000 / epoch 5,000,000; lane 1 heat 1 stopped at 30s.
    let s = sessionReducer(running(cfg(), 1000), { type: "STOP", key: "1-1", now: 31_000 });
    s = sessionReducer(s, { type: "SPLIT", key: "2-1", now: 16_000 }); // ignored (splits off)
    const saved = JSON.parse(JSON.stringify(serializeSession(s)));

    // Page 2: reloaded 45s after Start; performance.now() restarted near 0.
    const perfNow = 200;
    const epochNow = 5_000_000 + 45_000;
    const r = deserializeSession(saved, perfNow, epochNow);

    expect(r.phase).toBe("running");
    expect(perfNow - r.t0).toBe(45_000); // master clock
    expect(formatFinal(swimmerTime(r.stops["1-1"], r.t0, 0))).toBe("30.00"); // stopped time unchanged
    const l2h2 = buildSlots(r.config).find((x) => x.key === "2-2");
    expect(formatRunning(perfNow - (r.t0 + l2h2.offsetMs))).toBe("35.0"); // still running
    expect(r.undoStack).toEqual(["1-1"]);
  });

  test("bad or missing saved data restores nothing", () => {
    expect(deserializeSession(null, 0, 0)).toBeNull();
    expect(deserializeSession({ v: 99 }, 0, 0)).toBeNull();
  });

  test("resync shifts every timestamp when performance.now() paused", () => {
    const s = sessionReducer(running(cfg(), 1000), { type: "STOP", key: "1-1", now: 21_000 });
    // 60s of wall time passed but performance.now() only moved 30s (phone was locked).
    const delta = resyncDelta(s, 31_000, 5_000_000 + 60_000);
    expect(delta).toBe(-30_000);
    const r = sessionReducer(s, { type: "RESYNC", perfNow: 31_000, epochNow: 5_000_000 + 60_000 });
    expect(31_000 - r.t0).toBe(60_000);
    expect(r.stops["1-1"] - r.t0).toBe(20_000);
    expect(resyncDelta(s, 21_000, 5_000_000 + 20_100)).toBe(0); // within tolerance
  });
});

describe("results", () => {
  const stopped = () => {
    let s = running(cfg({ lanes: 2, heats: 2, splits: true, label: "50, Free" }), 0);
    s = sessionReducer(s, { type: "SPLIT", key: "1-1", now: 15_000 });
    s = sessionReducer(s, { type: "STOP", key: "1-1", now: 31_000 }); // 31.00
    s = sessionReducer(s, { type: "STOP", key: "2-1", now: 29_870 }); // 29.87
    s = sessionReducer(s, { type: "STOP", key: "1-2", now: 42_500 }); // 32.50
    s = { ...s, assignments: { "2-1": "abc" } };
    return computeResults(s, { abc: "Ada Lane" });
  };

  test("places, stats, sort", () => {
    const rows = stopped();
    const fastest = sortResults(rows, "fastest");
    expect(fastest.map((r) => r.key)).toEqual(["2-1", "1-1", "1-2", "2-2"]);
    expect(fastest.map((r) => r.place)).toEqual([1, 2, 3, null]);
    expect(fastest[0].swimmer).toBe("Ada Lane");
    expect(rows.find((r) => r.key === "1-1").splitsMs).toEqual([15_000]);

    const st = resultStats(rows);
    expect(st.timed).toBe(3);
    expect(st.total).toBe(4);
    expect(formatFinal(st.fastest.timeMs)).toBe("29.87");
    expect(formatFinal(st.spreadMs)).toBe("2.63");
    expect(formatFinal(st.averageMs)).toBe("31.12");
    expect(sortResults(rows, "lane").map((r) => r.key)).toEqual(["1-1", "1-2", "2-1", "2-2"]);
  });

  test("no times → empty stats", () => {
    const rows = computeResults(running(cfg()));
    expect(resultStats(rows)).toMatchObject({ timed: 0, total: 12, fastest: null, averageMs: null });
  });

  test("CSV escapes and text output", () => {
    const rows = sortResults(stopped(), "lane");
    const csv = resultsToCsv(rows).split("\r\n");
    expect(csv[0]).toBe("Place,Lane,Heat,Swimmer,Left at,Time,Time (ms),Splits");
    expect(csv[1]).toBe("2,1,1,,0:00,31.00,31000,15.00");
    expect(csv[4]).toBe(",2,2,,0:10,,,");
    expect(resultsToCsv([{ ...rows[0], swimmer: 'Ann "Fish", Jr' }]).split("\r\n")[1]).toContain('"Ann ""Fish"", Jr"');
    expect(resultsToText(sortResults(stopped(), "fastest"), "50 Free")).toContain("1. L2 H1 Ada Lane: 29.87");
  });

  test("fill assigns in send-off order", () => {
    const slots = buildSlots(cfg({ lanes: 2, heats: 2 }));
    expect(fillAssignments(slots, ["a", "b", "c"])).toEqual({ "1-1": "a", "2-1": "b", "1-2": "c" });
  });
});
