import {
  formatRaceTime,
  formatInterval,
  solvePace,
  paceBreakdown,
  projectTimes,
  computeSendoffs,
  buildPracticeLine,
  splitWeights,
  computeSplits,
  findBestTime,
  computeCss,
  cssZones,
  equivalentDistance,
  relativeWidths,
} from "./paceMath";
import {
  parseSwimTime,
  parseTimeToSeconds,
  extractFirstIntervalSeconds,
  computeSectionTimeSeconds,
} from "./timeHelpers";
import { parseYardage } from "./yardageParser";
import { convertTime } from "./swimTimeConversion";

const sum = (arr) => arr.reduce((a, b) => a + b, 0);

// ─── parseSwimTime ───────────────────────────────────────────────────────────
describe("parseSwimTime", () => {
  test(":40 -> 40", () => expect(parseSwimTime(":40")).toBe(40));
  test("1:05:30 -> 3930", () => expect(parseSwimTime("1:05:30")).toBe(3930));
  test("52.3 -> 52.3", () => expect(parseSwimTime("52.3")).toBeCloseTo(52.3));
  test("abc -> null", () => expect(parseSwimTime("abc")).toBeNull());
  test("1:52.34 keeps hundredths", () => expect(parseSwimTime("1:52.34")).toBeCloseTo(112.34));
  test("plain seconds", () => expect(parseSwimTime("90")).toBe(90));
  test("empty / null -> null", () => {
    expect(parseSwimTime("")).toBeNull();
    expect(parseSwimTime(null)).toBeNull();
    expect(parseSwimTime(undefined)).toBeNull();
  });
  test("rejects out-of-range seconds and junk", () => {
    expect(parseSwimTime("1:75")).toBeNull();
    expect(parseSwimTime("1:2:3:4")).toBeNull();
    expect(parseSwimTime("1:3a")).toBeNull();
    expect(parseSwimTime("-5")).toBeNull();
  });
  test("parseTimeToSeconds still truncates (Practice Builder unchanged)", () => {
    expect(parseTimeToSeconds("1:52.34")).toBe(112);
  });
});

// ─── Formatting ──────────────────────────────────────────────────────────────
describe("formatting", () => {
  test("race times", () => {
    expect(formatRaceTime(69)).toBe("1:09.00");
    expect(formatRaceTime(34.5)).toBe("34.50");
    expect(formatRaceTime(5.25)).toBe("5.25");
    expect(formatRaceTime(3930.5)).toBe("1:05:30.50");
  });
  test("intervals", () => {
    expect(formatInterval(40)).toBe(":40");
    expect(formatInterval(100)).toBe("1:40");
    expect(formatInterval(1000)).toBe("16:40");
  });
  test("invalid -> em dash, never NaN", () => {
    expect(formatRaceTime(NaN)).toBe("—");
    expect(formatRaceTime(null)).toBe("—");
    expect(formatInterval(undefined)).toBe("—");
    expect(formatInterval(-3)).toBe("—");
  });
});

// ─── Pace ────────────────────────────────────────────────────────────────────
describe("pace", () => {
  test("500 yd in 5:45.00 -> 1:09.00 /100, 34.50 /50, 17.25 /25", () => {
    const r = solvePace({ solveFor: "pace", timeSec: parseSwimTime("5:45.00"), distance: 500 });
    expect(formatRaceTime(r.paceSec)).toBe("1:09.00");
    const b = paceBreakdown(r.paceSec, "SCY");
    expect(formatRaceTime(b.per50)).toBe("34.50");
    expect(formatRaceTime(b.perLength)).toBe("17.25");
    expect(b.lengthSize).toBe(25);
    expect(b.unit).toBe("yd");
  });
  test("solve for time and distance", () => {
    expect(solvePace({ solveFor: "time", paceSec: 69, distance: 500 }).timeSec).toBeCloseTo(345);
    expect(solvePace({ solveFor: "distance", paceSec: 69, timeSec: 345 }).distance).toBeCloseTo(500);
  });
  test("invalid inputs -> null", () => {
    expect(solvePace({ solveFor: "pace", timeSec: null, distance: 500 })).toBeNull();
    expect(solvePace({ solveFor: "distance", timeSec: 60, paceSec: 0 })).toBeNull();
  });
  test("LCM length is 50 m", () => {
    expect(paceBreakdown(80, "LCM").perLength).toBeCloseTo(40);
  });
  test("projection distances follow the course", () => {
    expect(projectTimes(60, "SCY").map((p) => p.distance)).toEqual([50, 100, 200, 500, 1000, 1650]);
    expect(projectTimes(60, "LCM").map((p) => p.distance)).toEqual([50, 100, 200, 400, 800, 1500]);
    expect(projectTimes(null, "SCY")).toEqual([]);
  });
});

// ─── Send-offs ───────────────────────────────────────────────────────────────
describe("send-offs", () => {
  const rows = computeSendoffs({
    reps: 10, distance: 125, basePaceSec: parseSwimTime("1:10"),
    restSec: parseSwimTime(":10"), stepSec: 5, lanes: 4, roundTo: 5,
  });

  test("10 x 125 -> 1:40, 1:45, 1:50, 2:00", () => {
    expect(rows.map((r) => formatInterval(r.sendoffSec))).toEqual(["1:40", "1:45", "1:50", "2:00"]);
  });
  test("Lane 1 set total 16:40", () => {
    expect(formatInterval(rows[0].totalSec)).toBe("16:40");
  });
  test("actual rest is never less than requested", () => {
    rows.forEach((r) => expect(r.restSec).toBeGreaterThanOrEqual(10));
  });
  test("round Off still rounds up to the whole second", () => {
    const [r] = computeSendoffs({ reps: 1, distance: 100, basePaceSec: 70.2, restSec: 0, stepSec: 0, lanes: 1, roundTo: 1 });
    expect(r.sendoffSec).toBe(71);
  });
  test("invalid inputs -> no rows", () => {
    expect(computeSendoffs({ reps: 10, distance: 0, basePaceSec: 70, lanes: 4, roundTo: 5 })).toEqual([]);
  });

  test("generated line is parsed correctly by the Practice Builder", () => {
    const line = buildPracticeLine(10, 125, rows);
    expect(line).toBe("10 x 125 @ 1:40 / 1:45 / 1:50 / 2:00");
    expect(extractFirstIntervalSeconds(line)).toBe(100);
    expect(computeSectionTimeSeconds({ type: "swim", content: line })).toBe(1000);
    expect(parseYardage(line)).toBe(1250);
  });
});

// ─── Race splits ─────────────────────────────────────────────────────────────
describe("race splits", () => {
  const goal = parseSwimTime("1:52.00");
  const splitsOf = (opts) => computeSplits({ goalSec: goal, distance: 200, ...opts }).splits.map((s) => s.split);

  test("200 Even, no dive -> 28.00 x4", () => {
    splitsOf({ strategy: "even", dive: false }).forEach((s) => expect(s).toBeCloseTo(28.0, 2));
  });
  test("200 Even, dive -> 27.00, 28.33, 28.33, 28.33, totaling 1:52.00", () => {
    const r = computeSplits({ goalSec: goal, distance: 200, strategy: "even", dive: true });
    const s = r.splits.map((x) => x.split);
    expect(s[0]).toBeCloseTo(27.0, 2);
    s.slice(1).forEach((x) => expect(x).toBeCloseTo(28.33, 2));
    expect(sum(s)).toBeCloseTo(112, 9);
    expect(formatRaceTime(r.splits[3].cumulative)).toBe("1:52.00");
  });
  test("200 Negative, no dive -> 28.28, 28.28, 27.72, 27.72", () => {
    const s = splitsOf({ strategy: "negative", dive: false });
    expect(s.map((x) => x.toFixed(2))).toEqual(["28.28", "28.28", "27.72", "27.72"]);
  });
  test("every strategy sums to the goal", () => {
    ["even", "negative", "positive", "descend"].forEach((strategy) => {
      [true, false].forEach((dive) => expect(sum(splitsOf({ strategy, dive }))).toBeCloseTo(112, 9));
    });
  });
  test("descend weights run 1.02 -> 0.98", () => {
    const w = splitWeights("descend", 5);
    expect(w[0]).toBeCloseTo(1.02);
    expect(w[4]).toBeCloseTo(0.98);
    expect(splitWeights("descend", 1)).toEqual([1]);
  });
  test("summary: front, back, signed differential", () => {
    const r = computeSplits({ goalSec: goal, distance: 200, strategy: "negative", dive: false });
    expect(r.avg).toBeCloseTo(28);
    expect(r.front).toBeCloseTo(56.56);
    expect(r.back).toBeCloseTo(55.44);
    expect(r.diff).toBeCloseTo(-1.12);
  });
  test("single 50 ignores the dive and has no back half", () => {
    const r = computeSplits({ goalSec: 25, distance: 50, strategy: "even", dive: true });
    expect(r.splits[0].split).toBe(25);
    expect(r.back).toBeNull();
  });
  test("invalid goal -> null", () => {
    expect(computeSplits({ goalSec: null, distance: 200, strategy: "even" })).toBeNull();
  });
});

// ─── Best time lookup ────────────────────────────────────────────────────────
describe("findBestTime", () => {
  const swimmer = {
    bestTimes: [
      { event: "200 Free", course: "SCY", time: 115.5 },
      { event: "200 Free", course: "SCY", time: 112.1 },
      { event: "500 Free", course: "SCY", time: 300 },
    ],
  };
  test("exact course match picks the fastest", () => {
    expect(findBestTime(swimmer, "Free", 200, "SCY", convertTime, parseSwimTime))
      .toEqual({ timeSec: 112.1, converted: false, fromCourse: "SCY" });
  });
  test("other course is converted and labeled", () => {
    const r = findBestTime(swimmer, "Free", 200, "LCM", convertTime, parseSwimTime);
    expect(r.converted).toBe(true);
    expect(r.fromCourse).toBe("SCY");
    expect(r.timeSec).toBeCloseTo(112.1 * 1.1328, 1);
  });
  test("LD pair: SCY 500 -> LCM 400", () => {
    const r = findBestTime(swimmer, "Free", 400, "LCM", convertTime, parseSwimTime);
    expect(r.timeSec).toBeCloseTo(300 * 0.8925, 1);
  });
  test("no time -> null", () => {
    expect(findBestTime(swimmer, "Fly", 100, "SCY", convertTime, parseSwimTime)).toBeNull();
    expect(findBestTime(null, "Free", 200, "SCY", convertTime, parseSwimTime)).toBeNull();
  });
});

// ─── Display helpers ─────────────────────────────────────────────────────────
describe("display helpers", () => {
  test("equivalentDistance maps LD events across courses", () => {
    expect(equivalentDistance(500, "LCM")).toBe(400);
    expect(equivalentDistance(1500, "SCY")).toBe(1650);
    expect(equivalentDistance(100, "SCM")).toBe(100);
  });
  test("relativeWidths: fastest is longest", () => {
    expect(relativeWidths([27, 28, 29])).toEqual([1, expect.closeTo(0.675), 0.35]);
    expect(relativeWidths([28, 28])).toEqual([1, 1]);
  });
});

// ─── CSS / training zones ────────────────────────────────────────────────────
describe("training zones", () => {
  test("CSS from 4:40.0 / 2:12.0 -> 1:14.0 /100; Z2 -> 1:32.5", () => {
    const css = computeCss(parseSwimTime("4:40.0"), parseSwimTime("2:12.0"));
    expect(css).toBeCloseTo(74);
    expect(formatRaceTime(css)).toBe("1:14.00");
    const z2 = cssZones(css).find((z) => z.id === "Z2");
    expect(z2.paceSec).toBeCloseTo(92.5);
    expect(formatRaceTime(z2.paceSec)).toBe("1:32.50");
    expect(z2.percent).toBe(125);
  });
  test("T400 must be greater than T200", () => {
    expect(computeCss(130, 132)).toBeNull();
    expect(computeCss(null, 132)).toBeNull();
    expect(cssZones(null)).toEqual([]);
  });
});
