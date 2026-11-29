// Pure logic for the multi-swimmer Stopwatch (Coaches Tools). No React, no DOM.
//
// Timing model: the coach presses Start once (t0). Every slot (lane × heat) has a
// send-off offset. A slot's time is stopTimestamp − (t0 + offsetMs). All times are
// derived from timestamps; nothing is ever accumulated from timer ticks.

// ── Constants ────────────────────────────────────────────────────────────────

export const LIMITS = {
  lanes: { min: 1, max: 8 },
  heats: { min: 1, max: 6 },
};

export const GAP_PRESETS = [5, 10, 15, 20];

export const MODES = { HEAT: "heat", SINGLE: "single" };

export const MODE_OPTIONS = [
  { value: MODES.HEAT, label: "Heats go together" },
  { value: MODES.SINGLE, label: "One at a time" },
];

export const DEFAULT_CONFIG = {
  label: "",
  lanes: 4,
  heats: 3,
  gapInput: "10",
  mode: MODES.HEAT,
  splits: false,
  beep: true,
  wakeLock: true,
};

export const clamp = (n, { min, max }) => Math.min(max, Math.max(min, n));

// ── Offsets ──────────────────────────────────────────────────────────────────

/**
 * Seconds after Start that this lane/heat leaves the wall.
 *   heat:   (heat − 1) × gap                       — all lanes in a heat go together
 *   single: ((heat − 1) × lanes + (lane − 1)) × gap — one swimmer at a time across the lanes
 */
export function offsetSeconds(lane, heat, { lanes, gap, mode = MODES.HEAT }) {
  if (mode === MODES.SINGLE) return ((heat - 1) * lanes + (lane - 1)) * gap;
  return (heat - 1) * gap;
}

/**
 * Parse the "time between heats" input. Accepts "10", ":10", "7.5", ":07.5", "1:05".
 * Empty or invalid input falls back to 0 seconds and returns a warning.
 */
export function parseGap(input) {
  const raw = String(input ?? "").trim();
  if (raw === "") return { seconds: 0, warning: "No gap entered. Using 0 seconds." };

  const bad = { seconds: 0, warning: `"${raw}" isn't a valid gap. Using 0 seconds.` };
  const s = raw.startsWith(":") ? raw.slice(1) : raw;
  const num = /^\d+(\.\d+)?$|^\.\d+$/;

  if (s.includes(":")) {
    const [m, sec, ...rest] = s.split(":");
    if (rest.length || !/^\d+$/.test(m) || !num.test(sec)) return bad;
    const secs = Number(sec);
    if (secs >= 60) return bad;
    return { seconds: Number(m) * 60 + secs, warning: null };
  }
  if (!num.test(s)) return bad;
  return { seconds: Number(s), warning: null };
}

export const slotKey = (lane, heat) => `${lane}-${heat}`;

/** Every lane × heat slot with its offset, sorted lane-then-heat. */
export function buildSlots(config) {
  const lanes = clamp(config.lanes, LIMITS.lanes);
  const heats = clamp(config.heats, LIMITS.heats);
  const gap = parseGap(config.gapInput).seconds;
  const slots = [];
  for (let lane = 1; lane <= lanes; lane++) {
    for (let heat = 1; heat <= heats; heat++) {
      const offset = offsetSeconds(lane, heat, { lanes, gap, mode: config.mode });
      slots.push({ key: slotKey(lane, heat), lane, heat, offsetSec: offset, offsetMs: Math.round(offset * 1000) });
    }
  }
  return slots;
}

/** Slots in the order they leave the wall (offset, then lane). */
export function sendOffOrder(slots) {
  return [...slots].sort((a, b) => a.offsetMs - b.offsetMs || a.lane - b.lane || a.heat - b.heat);
}

export function setupSummary(slots) {
  const last = slots.reduce((m, s) => Math.max(m, s.offsetSec), 0);
  return { timers: slots.length, lastOffsetSec: last };
}

export function modeHelp(mode, gap) {
  const g = formatGap(gap);
  return mode === MODES.SINGLE
    ? `Lane 1 goes, then lane 2 ${g} later, across all lanes, then heat 2 starts back at lane 1.`
    : `Every lane's heat 1 leaves on Start; heat 2 leaves ${g} later, and so on.`;
}

// ── Status ───────────────────────────────────────────────────────────────────

/** "ready" (not started) | "waiting" (before send-off) | "running" | "done" */
export function slotStatus(now, t0, offsetMs, stopMs) {
  if (t0 == null) return "ready";
  if (stopMs != null) return "done";
  if (now < t0 + offsetMs) return "waiting";
  return "running";
}

export const swimmerTime = (stopTimestamp, t0, offsetMs) => stopTimestamp - (t0 + offsetMs);

/** Whole seconds left until a waiting slot leaves (7 → shown as "-7s"). */
export const countdownSeconds = (now, t0, offsetMs) => Math.max(0, Math.ceil((t0 + offsetMs - now) / 1000));

export function statusLine(now, t0, slots, stops, mode) {
  if (t0 == null) return "Press Start when the first swimmer leaves";
  let next = null;
  let running = 0;
  for (const s of slots) {
    const st = slotStatus(now, t0, s.offsetMs, stops[s.key]);
    if (st === "running") running++;
    else if (st === "waiting" && (!next || s.offsetMs < next.offsetMs || (s.offsetMs === next.offsetMs && s.lane < next.lane))) next = s;
  }
  if (next) {
    const secs = countdownSeconds(now, t0, next.offsetMs);
    return mode === MODES.SINGLE
      ? `Next: Lane ${next.lane}, heat ${next.heat} goes in ${secs}s`
      : `Heat ${next.heat} goes in ${secs}s`;
  }
  if (running > 0) return `Everyone is off · ${running} still swimming`;
  return "All swimmers finished";
}

/** True while anything still needs a live repaint (a countdown or a running clock). */
export function needsTicking(t0, slots, stops) {
  if (t0 == null) return false;
  return slots.some((s) => stops[s.key] == null);
}

// ── Formatting ───────────────────────────────────────────────────────────────
// Stopwatches truncate (never round up), so 29.879 shows as 29.87. The tiny
// epsilon guards float noise, e.g. 33410 / 10 landing on 3340.9999.

function split(ms, unit) {
  const units = Math.floor(Math.max(0, ms) / unit + 1e-6);
  const perSec = 1000 / unit;
  const totalSec = Math.floor(units / perSec);
  return { m: Math.floor(totalSec / 60), s: totalSec % 60, frac: units % perSec };
}

function compose({ m, s, frac }, digits) {
  const f = String(frac).padStart(digits, "0");
  return m > 0 ? `${m}:${String(s).padStart(2, "0")}.${f}` : `${s}.${f}`;
}

/** Live clock in tenths: 34.5, 1:02.4 */
export const formatRunning = (ms) => compose(split(ms, 100), 1);

/** Final time in hundredths: 29.87, 1:02.41 */
export const formatFinal = (ms) => compose(split(ms, 10), 2);

/** Send-off offset as m:ss (0:10, 1:50). Fractional gaps keep one decimal: 0:07.5 */
export function formatOffset(sec) {
  const tenths = Math.round(Math.max(0, sec) * 10);
  const whole = Math.floor(tenths / 10);
  const base = `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
  return tenths % 10 ? `${base}.${tenths % 10}` : base;
}

/** Gap as ":10" or ":07.5" (or "1:05"). */
export function formatGap(sec) {
  const o = formatOffset(sec);
  return o.startsWith("0:") ? o.slice(1) : o;
}

// ── Session reducer (pure — the React page wires it to useReducer) ────────────

export function initialSession(config = DEFAULT_CONFIG) {
  return {
    phase: "setup", // setup → running → results
    config: { ...DEFAULT_CONFIG, ...config },
    assignments: {}, // slotKey → swimmerId
    ...clearedTimes(),
  };
}

function clearedTimes() {
  return { t0: null, t0Epoch: null, stops: {}, splits: {}, undoStack: [] };
}

function findSlot(config, key) {
  return buildSlots(config).find((s) => s.key === key);
}

export function sessionReducer(state, action) {
  switch (action.type) {
    case "SET_CONFIG":
      return { ...state, config: { ...state.config, ...action.patch } };
    case "LOAD_SETUP":
      return { ...state, config: { ...DEFAULT_CONFIG, ...action.config } };
    case "ASSIGN": {
      const assignments = { ...state.assignments };
      if (action.swimmerId) assignments[action.key] = action.swimmerId;
      else delete assignments[action.key];
      return { ...state, assignments };
    }
    case "SET_ASSIGNMENTS":
      return { ...state, assignments: { ...action.assignments } };
    case "GO_TO_TIMER":
      return { ...state, phase: "running", ...clearedTimes() };
    case "START":
      if (state.t0 != null) return state;
      return { ...state, t0: action.t0, t0Epoch: action.t0Epoch };
    case "STOP": {
      const slot = findSlot(state.config, action.key);
      if (!slot) return state;
      // Only a running tile can be stopped — waiting/done/ready taps are no-ops,
      // which also means a double tap can never overwrite a time.
      if (slotStatus(action.now, state.t0, slot.offsetMs, state.stops[slot.key]) !== "running") return state;
      return {
        ...state,
        stops: { ...state.stops, [slot.key]: action.now },
        undoStack: [...state.undoStack, slot.key],
      };
    }
    case "SPLIT": {
      const slot = findSlot(state.config, action.key);
      if (!slot || !state.config.splits) return state;
      if (slotStatus(action.now, state.t0, slot.offsetMs, state.stops[slot.key]) !== "running") return state;
      const list = state.splits[slot.key] || [];
      return { ...state, splits: { ...state.splits, [slot.key]: [...list, action.now] } };
    }
    case "STOP_ALL": {
      const stops = { ...state.stops };
      const undoStack = [...state.undoStack];
      for (const s of sendOffOrder(buildSlots(state.config))) {
        if (slotStatus(action.now, state.t0, s.offsetMs, stops[s.key]) === "running") {
          stops[s.key] = action.now;
          undoStack.push(s.key);
        }
      }
      return { ...state, stops, undoStack };
    }
    case "UNDO": {
      if (!state.undoStack.length) return state;
      const undoStack = state.undoStack.slice(0, -1);
      const key = state.undoStack[state.undoStack.length - 1];
      const stops = { ...state.stops };
      delete stops[key];
      return { ...state, stops, undoStack };
    }
    case "RESET":
    case "RUN_AGAIN":
      return { ...state, phase: "running", ...clearedTimes() };
    case "SHOW_RESULTS":
      return { ...state, phase: "results" };
    case "BACK_TO_TIMER":
      return { ...state, phase: "running" };
    case "EDIT_SETUP":
      return { ...state, phase: "setup", ...clearedTimes() };
    case "RESYNC": {
      // Shift every timestamp by the same delta: durations stay exactly the same,
      // only the clock they're measured on moves (see resyncDelta).
      const d = action.delta ?? resyncDelta(state, action.perfNow, action.epochNow);
      if (state.t0 == null || !d) return state;
      const shift = (obj, fn) => Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, fn(v)]));
      return {
        ...state,
        t0: state.t0 + d,
        stops: shift(state.stops, (v) => v + d),
        splits: shift(state.splits, (list) => list.map((v) => v + d)),
      };
    }
    case "RESTORE":
      return action.state;
    default:
      return state;
  }
}

// ── Persistence ──────────────────────────────────────────────────────────────
// performance.now() restarts at 0 on every page load, so the saved form stores
// t0 as an epoch (Date.now()) and every stop/split relative to t0.

export function serializeSession(state) {
  const rel = (v) => v - state.t0;
  const started = state.t0 != null;
  return {
    v: 1,
    phase: state.phase,
    config: state.config,
    assignments: state.assignments,
    t0Epoch: started ? state.t0Epoch : null,
    stopsRel: started ? Object.fromEntries(Object.entries(state.stops).map(([k, v]) => [k, rel(v)])) : {},
    splitsRel: started ? Object.fromEntries(Object.entries(state.splits).map(([k, l]) => [k, l.map(rel)])) : {},
    undoStack: started ? state.undoStack : [],
  };
}

/** Rebuild a live session. perfNow/epochNow are performance.now() and Date.now() right now. */
export function deserializeSession(saved, perfNow, epochNow) {
  if (!saved || saved.v !== 1 || !saved.config) return null;
  const base = initialSession(saved.config);
  const phase = ["setup", "running", "results"].includes(saved.phase) ? saved.phase : "setup";
  const out = { ...base, phase, assignments: saved.assignments || {} };
  if (saved.t0Epoch == null) return out;
  const t0 = perfNow - (epochNow - saved.t0Epoch);
  const abs = (v) => t0 + v;
  return {
    ...out,
    t0,
    t0Epoch: saved.t0Epoch,
    stops: Object.fromEntries(Object.entries(saved.stopsRel || {}).map(([k, v]) => [k, abs(v)])),
    splits: Object.fromEntries(Object.entries(saved.splitsRel || {}).map(([k, l]) => [k, l.map(abs)])),
    undoStack: saved.undoStack || [],
  };
}

/**
 * Some phones pause performance.now() while the screen is locked, but Date.now()
 * keeps going. Returns how far t0 must move so both clocks agree again (0 if close).
 */
export function resyncDelta(state, perfNow, epochNow, toleranceMs = 250) {
  if (state.t0 == null || state.t0Epoch == null) return 0;
  const drift = (epochNow - state.t0Epoch) - (perfNow - state.t0);
  return Math.abs(drift) > toleranceMs ? -drift : 0;
}

// ── Results ──────────────────────────────────────────────────────────────────

export function computeResults(state, swimmerNames = {}) {
  const { t0, stops, splits, assignments } = state;
  const rows = buildSlots(state.config).map((s) => {
    const stop = stops[s.key];
    const timeMs = t0 != null && stop != null ? swimmerTime(stop, t0, s.offsetMs) : null;
    const start = t0 != null ? t0 + s.offsetMs : 0;
    const swimmerId = assignments[s.key] || null;
    return {
      ...s,
      swimmerId,
      swimmer: swimmerId ? swimmerNames[swimmerId] || "" : "",
      timeMs,
      splitsMs: (splits[s.key] || []).map((v) => v - start),
      place: null,
    };
  });
  const timed = rows.filter((r) => r.timeMs != null).sort((a, b) => a.timeMs - b.timeMs);
  timed.forEach((r, i) => {
    // Ties (to the hundredth) share a place.
    const prev = timed[i - 1];
    r.place = prev && formatFinal(prev.timeMs) === formatFinal(r.timeMs) ? prev.place : i + 1;
  });
  return rows;
}

export function sortResults(rows, by) {
  const copy = [...rows];
  if (by === "fastest") {
    return copy.sort((a, b) => {
      if (a.timeMs == null && b.timeMs == null) return a.lane - b.lane || a.heat - b.heat;
      if (a.timeMs == null) return 1;
      if (b.timeMs == null) return -1;
      return a.timeMs - b.timeMs;
    });
  }
  return copy.sort((a, b) => a.lane - b.lane || a.heat - b.heat);
}

export function resultStats(rows) {
  const timed = rows.filter((r) => r.timeMs != null);
  if (!timed.length) return { timed: 0, total: rows.length, fastest: null, slowest: null, averageMs: null, spreadMs: null };
  const sorted = [...timed].sort((a, b) => a.timeMs - b.timeMs);
  const fastest = sorted[0];
  const slowest = sorted[sorted.length - 1];
  return {
    timed: timed.length,
    total: rows.length,
    fastest,
    slowest,
    averageMs: timed.reduce((sum, r) => sum + r.timeMs, 0) / timed.length,
    spreadMs: slowest.timeMs - fastest.timeMs,
  };
}

const fmtSplits = (r) => r.splitsMs.map(formatFinal).join(" / ");

export function resultsToText(rows, label) {
  const lines = [label ? `${label} results` : "Stopwatch results"];
  for (const r of rows) {
    const who = r.swimmer ? ` ${r.swimmer}` : "";
    const time = r.timeMs != null ? formatFinal(r.timeMs) : "NT";
    const place = r.place ? `${r.place}. ` : "–  ";
    const sp = r.splitsMs.length ? ` (splits ${fmtSplits(r)})` : "";
    lines.push(`${place}L${r.lane} H${r.heat}${who}: ${time}${sp}`);
  }
  return lines.join("\n");
}

function csvCell(v) {
  const s = String(v ?? "");
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function resultsToCsv(rows) {
  const header = ["Place", "Lane", "Heat", "Swimmer", "Left at", "Time", "Time (ms)", "Splits"];
  const body = rows.map((r) => [
    r.place ?? "",
    r.lane,
    r.heat,
    r.swimmer,
    formatOffset(r.offsetSec),
    r.timeMs != null ? formatFinal(r.timeMs) : "",
    r.timeMs != null ? Math.round(r.timeMs) : "",
    fmtSplits(r),
  ]);
  return [header, ...body].map((row) => row.map(csvCell).join(",")).join("\r\n");
}

/** Fill slots in send-off order with the given swimmer ids; the rest become Unassigned. */
export function fillAssignments(slots, swimmerIds) {
  const out = {};
  sendOffOrder(slots).forEach((s, i) => {
    if (swimmerIds[i]) out[s.key] = swimmerIds[i];
  });
  return out;
}

export function setupName(config) {
  if (config.label && config.label.trim()) return config.label.trim();
  const gap = formatGap(parseGap(config.gapInput).seconds);
  return `${config.lanes}×${config.heats} @ ${gap}${config.mode === MODES.SINGLE ? " single" : ""}`;
}
