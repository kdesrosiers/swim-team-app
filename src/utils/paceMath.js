/**
 * paceMath.js
 *
 * Pure math for the Pace Calculator (Coaches Tools). No React here — the
 * page component only holds input state and calls these functions, which
 * keeps every formula unit-testable (see paceMath.test.js).
 *
 * Conventions: all times are seconds (floats); invalid input yields null,
 * never NaN, and nothing in this file throws.
 */

// ─────────────────────────────────────────────────────────────────────────────
// Config (tune here)
// ─────────────────────────────────────────────────────────────────────────────
export const COURSES = ["SCY", "SCM", "LCM"];

export const EVENT_DISTANCES = {
  SCY: [50, 100, 200, 500, 1000, 1650],
  SCM: [50, 100, 200, 400, 800, 1500],
  LCM: [50, 100, 200, 400, 800, 1500],
};

export const STROKES = ["Free", "Back", "Breast", "Fly", "IM"];

// Race split strategies. `weights(n)` returns one weight per 50.
// split_i = goal × w_i ÷ Σw, so weights only need to be relative.
export const SPLIT_CONFIG = {
  diveBonus: 1.0, // seconds faster on the first 50 with a dive start
  strategies: {
    even:     { label: "Even",     front: 1,     back: 1 },
    negative: { label: "Negative", front: 1.01,  back: 0.99 },
    positive: { label: "Positive", front: 0.985, back: 1.015 },
    descend:  { label: "Descend",  from: 1.02,   to: 0.98 },
  },
};

// Training zones as pace-time multipliers of CSS (pace /100).
export const CSS_ZONES = [
  { id: "Z1", name: "Recovery",  multiplier: 1.40, use: "Warm-up, cool-down, active recovery" },
  { id: "Z2", name: "Aerobic",   multiplier: 1.25, use: "Base endurance, long aerobic sets" },
  { id: "Z3", name: "Threshold", multiplier: 1.00, use: "CSS sets, e.g. 10 x 100 on short rest" },
  { id: "Z4", name: "VO2 max",   multiplier: 0.92, use: "Hard repeats with near-equal rest" },
  { id: "Z5", name: "Sprint",    multiplier: 0.85, use: "Short all-out efforts, full recovery" },
];

// Send-off rounding: seconds to round UP to (Off = whole second).
export const ROUND_OPTIONS = [
  { label: "Off", value: 1 },
  { label: ":05", value: 5 },
  { label: ":10", value: 10 },
];

// Long-distance event pairs (yards ↔ meters) used when matching best times.
const LD_PAIRS = { 500: 400, 1000: 800, 1650: 1500, 400: 500, 800: 1000, 1500: 1650 };

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────
const isPos = (n) => typeof n === "number" && Number.isFinite(n) && n > 0;
const isNonNeg = (n) => typeof n === "number" && Number.isFinite(n) && n >= 0;

export const unitFor = (course) => (course === "SCY" ? "yd" : "m");
export const lengthFor = (course) => (course === "LCM" ? 50 : 25);

/** Keep an event distance valid when the course changes (500 ↔ 400, etc.). */
export function equivalentDistance(distance, course) {
  const list = EVENT_DISTANCES[course] || EVENT_DISTANCES.SCY;
  if (list.includes(distance)) return distance;
  if (list.includes(LD_PAIRS[distance])) return LD_PAIRS[distance];
  return 200;
}

/**
 * Bar widths (0–1) for a list of split times: the fastest split gets the
 * longest bar, the slowest gets `minWidth`. All-equal splits → full bars.
 */
export function relativeWidths(values, minWidth = 0.35) {
  const valid = values.filter(isPos);
  if (valid.length === 0) return values.map(() => 0);
  const lo = Math.min(...valid);
  const hi = Math.max(...valid);
  if (hi - lo < 1e-9) return values.map(() => 1);
  return values.map((v) => (isPos(v) ? minWidth + ((hi - v) / (hi - lo)) * (1 - minWidth) : 0));
}

// ─────────────────────────────────────────────────────────────────────────────
// Formatting
// ─────────────────────────────────────────────────────────────────────────────

/** Race time: "ss.hh" under a minute, "m:ss.hh", or "h:mm:ss.hh". "—" if invalid. */
export function formatRaceTime(sec) {
  if (!isNonNeg(sec)) return "—";
  const hundredths = Math.round(sec * 100);
  const h = Math.floor(hundredths / 360000);
  const m = Math.floor((hundredths % 360000) / 6000);
  const s = (hundredths % 6000) / 100;
  const ss = s.toFixed(2);
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${ss.padStart(5, "0")}`;
  if (m > 0) return `${m}:${ss.padStart(5, "0")}`;
  return ss;
}

/** Interval: ":40" under a minute, "m:ss", or "h:mm:ss" (whole seconds). "—" if invalid. */
export function formatInterval(sec) {
  if (!isNonNeg(sec)) return "—";
  const total = Math.round(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${s}`;
  if (m > 0) return `${m}:${s}`;
  return `:${s}`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Tab 1 — Pace
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Solve the missing one of time / distance / pace-per-100.
 * @returns {{ timeSec, distance, paceSec } | null}
 */
export function solvePace({ solveFor, timeSec, distance, paceSec }) {
  if (solveFor === "pace") {
    if (!isPos(timeSec) || !isPos(distance)) return null;
    return { timeSec, distance, paceSec: timeSec / (distance / 100) };
  }
  if (solveFor === "time") {
    if (!isPos(paceSec) || !isPos(distance)) return null;
    return { timeSec: (paceSec * distance) / 100, distance, paceSec };
  }
  if (solveFor === "distance") {
    if (!isPos(timeSec) || !isPos(paceSec)) return null;
    return { timeSec, distance: (timeSec / paceSec) * 100, paceSec };
  }
  return null;
}

/** Pace per 100 broken down per 50, per length, and as speed (units/s). */
export function paceBreakdown(paceSec, course) {
  if (!isPos(paceSec)) return null;
  const lengthSize = lengthFor(course);
  return {
    per100: paceSec,
    per50: paceSec / 2,
    perLength: (paceSec * lengthSize) / 100,
    lengthSize,
    speed: 100 / paceSec,
    unit: unitFor(course),
  };
}

/** Straight-line projection of a pace across the course's event distances. */
export function projectTimes(paceSec, course) {
  if (!isPos(paceSec)) return [];
  return (EVENT_DISTANCES[course] || EVENT_DISTANCES.SCY).map((distance) => ({
    distance,
    timeSec: (paceSec * distance) / 100,
  }));
}

// ─────────────────────────────────────────────────────────────────────────────
// Tab 2 — Send-offs
// ─────────────────────────────────────────────────────────────────────────────

/** Round up to the next multiple of `step`, ignoring float noise (99.9999 → 100). */
export function ceilTo(sec, step) {
  const r = isPos(step) ? step : 1;
  return Math.ceil(sec / r - 1e-9) * r;
}

/**
 * Per-lane send-offs. Lane i (0-based) pace = base + i × step.
 * Send-offs always round UP so swimmers never get less rest than asked.
 * @returns {Array<{ lane, paceSec, swimSec, sendoffSec, restSec, totalSec }>}
 */
export function computeSendoffs({ reps, distance, basePaceSec, restSec, stepSec, lanes, roundTo }) {
  if (!isPos(reps) || !isPos(distance) || !isPos(basePaceSec)) return [];
  const rest = isNonNeg(restSec) ? restSec : 0;
  const step = isNonNeg(stepSec) ? stepSec : 0;
  const laneCount = Math.max(1, Math.floor(lanes) || 1);

  return Array.from({ length: laneCount }, (_, i) => {
    const paceSec = basePaceSec + i * step;
    const swimSec = (paceSec * distance) / 100;
    const sendoffSec = ceilTo(swimSec + rest, roundTo);
    return {
      lane: i + 1,
      paceSec,
      swimSec,
      sendoffSec,
      restSec: sendoffSec - swimSec,
      totalSec: reps * sendoffSec,
    };
  });
}

/**
 * Practice Builder line, e.g. "10 x 125 @ 1:40 / 1:45 / 1:50 / 2:00".
 * Uses an ASCII "@" — extractFirstIntervalSeconds() looks for exactly that.
 */
export function buildPracticeLine(reps, distance, rows) {
  if (!isPos(reps) || !isPos(distance) || !rows || rows.length === 0) return "";
  const sendoffs = rows.map((r) => formatInterval(r.sendoffSec)).join(" / ");
  return `${reps} x ${distance} @ ${sendoffs}`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Tab 3 — Race Splits
// ─────────────────────────────────────────────────────────────────────────────

/** One relative weight per 50 for the given strategy. */
export function splitWeights(strategy, n, config = SPLIT_CONFIG) {
  if (!(n >= 1)) return [];
  const cfg = config.strategies[strategy] || config.strategies.even;
  if (cfg.from !== undefined) {
    if (n === 1) return [1];
    return Array.from({ length: n }, (_, i) => cfg.from + ((cfg.to - cfg.from) * i) / (n - 1));
  }
  return Array.from({ length: n }, (_, i) => (i < n / 2 ? cfg.front : cfg.back));
}

/**
 * Splits per 50 for a goal time. Splits always sum to the goal.
 * @returns {{ splits: Array<{ at, split, cumulative }>, avg, front, back, diff } | null}
 */
export function computeSplits({ goalSec, distance, strategy, dive }, config = SPLIT_CONFIG) {
  if (!isPos(goalSec) || !isPos(distance)) return null;
  const n = Math.round(distance / 50);
  if (n < 1) return null;

  const weights = splitWeights(strategy, n, config);
  const sum = weights.reduce((a, b) => a + b, 0);
  const raw = weights.map((w) => (goalSec * w) / sum);

  // Dive: first 50 is faster; spread that time evenly across the rest.
  if (dive && n > 1) {
    raw[0] -= config.diveBonus;
    for (let i = 1; i < n; i++) raw[i] += config.diveBonus / (n - 1);
  }

  let cumulative = 0;
  const splits = raw.map((split, i) => {
    cumulative += split;
    return { at: (i + 1) * 50, split, cumulative };
  });
  // Pin the final cumulative to the goal so float drift never shows.
  splits[n - 1].cumulative = goalSec;

  const frontCount = Math.ceil(n / 2);
  const front = raw.slice(0, frontCount).reduce((a, b) => a + b, 0);
  const back = n > 1 ? goalSec - front : null;

  return {
    splits,
    avg: goalSec / n,
    front,
    back,
    diff: back == null ? null : back - front,
  };
}

/**
 * Look up a swimmer's best time for stroke/distance/course.
 * Falls back to the fastest time in another course, converted with the
 * injected `convertTime` (from swimTimeConversion.js) — injected so this
 * stays pure and testable.
 * @returns {{ timeSec, converted, fromCourse } | null}
 */
export function findBestTime(swimmer, stroke, distance, course, convertTime, parse) {
  const times = swimmer?.bestTimes;
  if (!Array.isArray(times) || !stroke || !isPos(distance)) return null;

  const fastest = (list) =>
    list.reduce((best, t) => (isPos(t.time) && (!best || t.time < best.time) ? t : best), null);
  const named = (d) => `${d} ${stroke}`.toLowerCase();
  const isLdFree = stroke === "Free" && LD_PAIRS[distance] !== undefined;

  // Exact course. (The roster modal only labels "500/1000/1650 Free", so for
  // metric LD events also accept the paired yard label in the same course.)
  const exactNames = [named(distance)];
  if (isLdFree) exactNames.push(named(LD_PAIRS[distance]));
  const exact = fastest(
    times.filter((t) => t.course === course && exactNames.includes(String(t.event).toLowerCase()))
  );
  if (exact) return { timeSec: exact.time, converted: false, fromCourse: course };

  if (typeof convertTime !== "function" || typeof parse !== "function") return null;

  // Other courses → convert. Source distance depends on the source course.
  let best = null;
  for (const from of COURSES.filter((c) => c !== course)) {
    let srcDist = distance;
    if (isLdFree && (from === "SCY") !== (course === "SCY")) srcDist = LD_PAIRS[distance];
    const srcNames = [named(srcDist)];
    if (isLdFree) srcNames.push(named(LD_PAIRS[srcDist]));

    const t = fastest(
      times.filter((x) => x.course === from && srcNames.includes(String(x.event).toLowerCase()))
    );
    if (!t) continue;
    try {
      const { convertedTime } = convertTime(formatRaceTime(t.time), from, course, stroke.toUpperCase(), srcDist);
      const sec = parse(convertedTime);
      if (isPos(sec) && (!best || sec < best.timeSec)) {
        best = { timeSec: sec, converted: true, fromCourse: from };
      }
    } catch {
      // unsupported event for conversion — skip this course
    }
  }
  return best;
}

// ─────────────────────────────────────────────────────────────────────────────
// Tab 4 — Training Zones (Critical Swim Speed)
// ─────────────────────────────────────────────────────────────────────────────

/** CSS pace per 100 = (T400 − T200) ÷ 2. Null unless T400 > T200 > 0. */
export function computeCss(t400, t200) {
  if (!isPos(t400) || !isPos(t200) || t400 <= t200) return null;
  return (t400 - t200) / 2;
}

/** Zone rows with target pace /100. */
export function cssZones(cssPaceSec, zones = CSS_ZONES) {
  if (!isPos(cssPaceSec)) return [];
  return zones.map((z) => ({
    ...z,
    percent: Math.round(z.multiplier * 100),
    paceSec: cssPaceSec * z.multiplier,
  }));
}
