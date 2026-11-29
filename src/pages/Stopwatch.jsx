import React, { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { Link } from "react-router-dom";
import toast from "react-hot-toast";
import { listSwimmers, listRosterGroups } from "../api/swimmers";
import { downloadBlob } from "../utils/downloadBlob";
import { copyText } from "../utils/copyText";
import { createBeeper, vibrate } from "../utils/beeper";
import { useWakeLock } from "../hooks/useWakeLock";
import {
  LIMITS,
  GAP_PRESETS,
  MODE_OPTIONS,
  clamp,
  parseGap,
  buildSlots,
  setupSummary,
  modeHelp,
  slotStatus,
  swimmerTime,
  countdownSeconds,
  statusLine,
  needsTicking,
  formatRunning,
  formatFinal,
  formatOffset,
  formatGap,
  initialSession,
  sessionReducer,
  serializeSession,
  deserializeSession,
  computeResults,
  sortResults,
  resultStats,
  resultsToText,
  resultsToCsv,
  fillAssignments,
  setupName,
} from "../utils/stopwatchMath";
import "./Stopwatch.css";

const SESSION_KEY = "stopwatch.session.v1";
const SETUPS_KEY = "stopwatch.setups.v1";
const RESET_CONFIRM_MS = 4000;

// localStorage can throw (private mode, blocked storage) — never let it break the page.
function readJSON(key, fallback) {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}
function writeJSON(key, value) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore
  }
}

// Lazy initializer for useReducer: runs once on mount and restores a saved
// session (including a run in progress) from localStorage.
function initSession() {
  return deserializeSession(readJSON(SESSION_KEY, null), performance.now(), Date.now()) || initialSession();
}

// event.timeStamp is the moment the finger touched the glass, on the same clock
// as performance.now(). Use it when it looks sane; otherwise use "now".
function eventTime(e) {
  const p = performance.now();
  const t = e && e.timeStamp;
  return t > 0 && t <= p && p - t < 1000 ? t : p;
}

// Handlers that fire on pointer DOWN (no wait for the finger to lift), plus
// Enter/Space for keyboard users. Deliberately no onClick, so it can't double-fire.
function press(fn) {
  return {
    onPointerDown: (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      fn(eventTime(e));
    },
    onKeyDown: (e) => {
      if ((e.key === "Enter" || e.key === " ") && !e.repeat) {
        e.preventDefault();
        fn(performance.now());
      }
    },
  };
}

/**
 * The current performance.now(), repainted with requestAnimationFrame — but only
 * while `ticking` is true, so an idle page doesn't re-render 60 times a second.
 */
function useNow(ticking) {
  const [now, setNow] = useState(() => performance.now());
  const frameRef = useRef(0); // the pending animation-frame id (no re-render needed)

  useEffect(() => {
    setNow(performance.now());
    if (!ticking) return undefined;
    const raf = window.requestAnimationFrame || ((cb) => window.setTimeout(() => cb(performance.now()), 50));
    const caf = window.cancelAnimationFrame || window.clearTimeout;
    let last = 0;
    const loop = () => {
      const t = performance.now();
      if (t - last >= 40) {
        // ~25 repaints a second is plenty for tenths; each one reads the clock fresh.
        last = t;
        setNow(t);
      }
      frameRef.current = raf(loop);
    };
    frameRef.current = raf(loop);
    return () => caf(frameRef.current); // cleanup: stop the loop
  }, [ticking]);

  return now;
}

// ── Small building blocks ────────────────────────────────────────────────────

function Segmented({ options, value, onChange, label }) {
  return (
    <div className="sw-seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          className={`sw-seg-btn${value === o.value ? " active" : ""}`}
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Stepper({ label, value, limits, onChange }) {
  return (
    <div className="sw-field">
      <span className="sw-label">{label}</span>
      <div className="sw-stepper">
        <button
          type="button"
          className="sw-step-btn"
          aria-label={`Fewer ${label.toLowerCase()}`}
          disabled={value <= limits.min}
          onClick={() => onChange(clamp(value - 1, limits))}
        >
          −
        </button>
        <span className="sw-step-value" aria-live="polite">
          {value}
        </span>
        <button
          type="button"
          className="sw-step-btn"
          aria-label={`More ${label.toLowerCase()}`}
          disabled={value >= limits.max}
          onClick={() => onChange(clamp(value + 1, limits))}
        >
          +
        </button>
      </div>
    </div>
  );
}

function Toggle({ label, checked, onChange, help }) {
  return (
    <label className="sw-check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        {label}
        {help && <span className="sw-help"> · {help}</span>}
      </span>
    </label>
  );
}

function Stat({ label, value, sub }) {
  return (
    <div className="sw-stat">
      <span className="sw-stat-value">{value}</span>
      <span className="sw-stat-label">{label}</span>
      {sub && <span className="sw-stat-sub">{sub}</span>}
    </div>
  );
}

// ── Page ─────────────────────────────────────────────────────────────────────

export default function Stopwatch() {
  // useReducer: every change to the session goes through one pure function
  // (sessionReducer in utils/stopwatchMath.js) as a named action.
  const [state, dispatch] = useReducer(sessionReducer, undefined, initSession);
  const { phase, config, t0, stops, splits, undoStack, assignments } = state;

  const slots = useMemo(() => buildSlots(config), [config]);
  const gap = useMemo(() => parseGap(config.gapInput), [config.gapInput]);
  const setConfig = (patch) => dispatch({ type: "SET_CONFIG", patch });

  // ── Roster + groups (optional; the stopwatch works without them) ──
  const [roster, setRoster] = useState([]);
  const [groups, setGroups] = useState([]);
  useEffect(() => {
    let cancelled = false; // ignore results that arrive after unmount
    listSwimmers({ active: true })
      .then((list) => !cancelled && setRoster(Array.isArray(list) ? list : []))
      .catch(() => {});
    listRosterGroups()
      .then((list) => !cancelled && setGroups(Array.isArray(list) ? list.filter((g) => g.isActive !== false) : []))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const sortedRoster = useMemo(
    () => [...roster].sort((a, b) => `${a.lastName} ${a.firstName}`.localeCompare(`${b.lastName} ${b.firstName}`)),
    [roster]
  );
  const swimmerNames = useMemo(
    () => Object.fromEntries(roster.map((s) => [s._id, `${s.firstName} ${s.lastName}`])),
    [roster]
  );

  // ── Persist the whole session on every change (survives refresh / locked phone) ──
  useEffect(() => {
    writeJSON(SESSION_KEY, serializeSession(state));
  }, [state]);

  // ── Live clock ──
  const ticking = phase === "running" && needsTicking(t0, slots, stops);
  const now = useNow(ticking);

  // ── Screen wake lock ──
  useWakeLock(phase === "running" && config.wakeLock);

  // ── Clock resync when the tab comes back (some phones pause performance.now()) ──
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        dispatch({ type: "RESYNC", perfNow: performance.now(), epochNow: Date.now() });
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);

  // ── Beeps ──
  // useRef with a lazy init keeps ONE beeper for the page's whole life.
  const beeperRef = useRef(null);
  if (!beeperRef.current) beeperRef.current = createBeeper();
  const [audioReady, setAudioReady] = useState(false);
  const unlockAudio = () => {
    if (config.beep && beeperRef.current.unlock()) setAudioReady(true);
  };
  useEffect(() => () => beeperRef.current.close(), []);

  // After a refresh there's been no tap yet, so audio is still locked: unlock on the next tap.
  useEffect(() => {
    if (phase !== "running" || !config.beep || audioReady) return undefined;
    const once = () => {
      if (beeperRef.current.unlock()) setAudioReady(true);
    };
    document.addEventListener("click", once);
    document.addEventListener("touchend", once);
    return () => {
      document.removeEventListener("click", once);
      document.removeEventListener("touchend", once);
    };
  }, [phase, config.beep, audioReady]);

  useEffect(() => {
    const beeper = beeperRef.current;
    if (phase !== "running" || t0 == null || !config.beep || !audioReady) return undefined;
    beeper.schedule(
      slots.map((s) => s.offsetSec),
      (performance.now() - t0) / 1000
    );
    return () => beeper.cancel(); // Reset / leaving the timer cancels pending beeps
  }, [phase, t0, slots, config.beep, audioReady]);

  // ── Reset needs a second tap within a few seconds ──
  const [confirmReset, setConfirmReset] = useState(false);
  useEffect(() => {
    if (!confirmReset) return undefined;
    const id = window.setTimeout(() => setConfirmReset(false), RESET_CONFIRM_MS);
    return () => window.clearTimeout(id); // cleanup if confirmed/cancelled first
  }, [confirmReset]);

  // ── Saved setups ──
  const [savedSetups, setSavedSetups] = useState(() => readJSON(SETUPS_KEY, []));
  const saveSetups = (list) => {
    setSavedSetups(list);
    writeJSON(SETUPS_KEY, list);
  };
  const saveCurrentSetup = () => {
    const name = setupName(config);
    const entry = { id: Date.now().toString(36), name, config: { ...config } };
    saveSetups([...savedSetups.filter((s) => s.name !== name), entry]);
    toast.success(`Saved "${name}"`);
  };

  // ── Actions ──
  const start = (time) => {
    unlockAudio();
    dispatch({ type: "START", t0: time, t0Epoch: Date.now() - (performance.now() - time) });
  };
  const stopSlot = (key, time) => {
    const before = stops[key];
    dispatch({ type: "STOP", key, now: time });
    if (before == null) vibrate(30);
  };
  const goToTimer = () => {
    unlockAudio(); // a real click: the best moment to unlock audio on iOS
    dispatch({ type: "GO_TO_TIMER" });
  };

  // ── Results ──
  const [sortBy, setSortBy] = useState("lane");
  const results = useMemo(
    () => (phase === "results" ? computeResults(state, swimmerNames) : []),
    [phase, state, swimmerNames]
  );
  const sortedResults = useMemo(() => sortResults(results, sortBy), [results, sortBy]);
  const stats = useMemo(() => resultStats(results), [results]);
  const anyAssigned = results.some((r) => r.swimmerId);

  const copyResults = async () => {
    const ok = await copyText(resultsToText(sortResults(results, "fastest"), config.label));
    ok ? toast.success("Results copied") : toast.error("Couldn't copy. Select the table instead.");
  };
  const downloadCsv = () => {
    const base = (config.label || "stopwatch").replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "stopwatch";
    const date = new Date().toISOString().slice(0, 10);
    downloadBlob(new Blob([resultsToCsv(sortedResults)], { type: "text/csv;charset=utf-8" }), `${base}-${date}.csv`);
  };

  // ── Fill lineup from a roster group ──
  const [fillGroup, setFillGroup] = useState("");
  const fillFromGroup = () => {
    const ids = sortedRoster
      .filter((s) => String(s.group?._id ?? s.group ?? "") === fillGroup)
      .map((s) => s._id);
    if (!ids.length) {
      toast.error("No active swimmers in that group");
      return;
    }
    dispatch({ type: "SET_ASSIGNMENTS", assignments: fillAssignments(slots, ids) });
    const used = Math.min(ids.length, slots.length);
    toast.success(ids.length > slots.length ? `Filled ${used} of ${ids.length} swimmers` : `Filled ${used} slots`);
  };

  const lanes = clamp(config.lanes, LIMITS.lanes);
  const heats = clamp(config.heats, LIMITS.heats);
  const laneNumbers = Array.from({ length: lanes }, (_, i) => i + 1);
  const slotAt = (lane, heat) => slots[(lane - 1) * heats + (heat - 1)];
  const summary = setupSummary(slots);

  return (
    <div className="sw-page">
      <header className="sw-header">
        <div>
          <nav className="sw-breadcrumb" aria-label="Breadcrumb">
            <Link to="/home/coaches">Coaches Tools</Link>
            <span aria-hidden="true"> / </span>
            <span>Stopwatch</span>
          </nav>
          <h1>Stopwatch</h1>
          <p className="sw-subtitle">One Start, a timer for every swimmer, staggered send-offs</p>
        </div>
        <ol className="sw-steps" aria-label="Progress">
          {["setup", "running", "results"].map((p, i) => (
            <li key={p} className={phase === p ? "active" : ""} aria-current={phase === p ? "step" : undefined}>
              {i + 1}. {p === "running" ? "Timer" : p[0].toUpperCase() + p.slice(1)}
            </li>
          ))}
        </ol>
      </header>

      {/* ───────────── Setup ───────────── */}
      {phase === "setup" && (
        <div className="sw-setup">
          <section className="sw-card">
            <h2>Set</h2>
            <label className="sw-field">
              <span className="sw-label">Set / event</span>
              <input
                className="sw-input"
                type="text"
                value={config.label}
                placeholder="50 Free"
                onChange={(e) => setConfig({ label: e.target.value })}
              />
            </label>

            <div className="sw-row">
              <Stepper label="Lanes" value={lanes} limits={LIMITS.lanes} onChange={(v) => setConfig({ lanes: v })} />
              <Stepper label="Heats per lane" value={heats} limits={LIMITS.heats} onChange={(v) => setConfig({ heats: v })} />
            </div>

            <div className="sw-field">
              <span className="sw-label">Time between heats</span>
              <div className="sw-inline">
                <Segmented
                  label="Quick picks"
                  options={GAP_PRESETS.map((s) => ({ value: s, label: formatGap(s) }))}
                  value={gap.warning ? null : gap.seconds}
                  onChange={(s) => setConfig({ gapInput: String(s) })}
                />
                <div className="sw-input-wrap">
                  <input
                    className={`sw-input sw-input--gap${gap.warning ? " invalid" : ""}`}
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    aria-label="Custom seconds between heats"
                    value={config.gapInput}
                    placeholder=":10"
                    onChange={(e) => setConfig({ gapInput: e.target.value })}
                  />
                  <span className="sw-suffix">sec</span>
                </div>
              </div>
              {gap.warning && (
                <span className="sw-help sw-help--warn" role="alert">
                  {gap.warning}
                </span>
              )}
            </div>

            <div className="sw-field">
              <span className="sw-label">Send-off order</span>
              <Segmented label="Send-off order" options={MODE_OPTIONS} value={config.mode} onChange={(m) => setConfig({ mode: m })} />
              <span className="sw-help">{modeHelp(config.mode, gap.seconds)}</span>
            </div>

            <div className="sw-toggles">
              <Toggle label="Record splits" checked={config.splits} onChange={(v) => setConfig({ splits: v })} />
              <Toggle label="Beep at each send-off" help="3-2-1-go" checked={config.beep} onChange={(v) => setConfig({ beep: v })} />
              <Toggle label="Keep screen awake" checked={config.wakeLock} onChange={(v) => setConfig({ wakeLock: v })} />
            </div>

            <div className="sw-field">
              <span className="sw-label">Saved setups</span>
              <div className="sw-chips">
                {savedSetups.map((s) => (
                  <span key={s.id} className="sw-chip">
                    <button type="button" className="sw-chip-load" onClick={() => dispatch({ type: "LOAD_SETUP", config: s.config })}>
                      {s.name}
                    </button>
                    <button
                      type="button"
                      className="sw-chip-remove"
                      aria-label={`Delete saved setup ${s.name}`}
                      onClick={() => saveSetups(savedSetups.filter((x) => x.id !== s.id))}
                    >
                      ×
                    </button>
                  </span>
                ))}
                <button type="button" className="sw-chip sw-chip--add" onClick={saveCurrentSetup}>
                  + Save current
                </button>
              </div>
            </div>
          </section>

          <section className="sw-card">
            <div className="sw-card-head">
              <h2>Lineup</h2>
              {groups.length > 0 ? (
                <div className="sw-inline">
                  <select
                    className="sw-input sw-select"
                    aria-label="Practice group"
                    value={fillGroup}
                    onChange={(e) => setFillGroup(e.target.value)}
                  >
                    <option value="">Choose group…</option>
                    {groups.map((g) => (
                      <option key={g._id} value={g._id}>
                        {g.name}
                      </option>
                    ))}
                  </select>
                  <button type="button" className="sw-btn" disabled={!fillGroup} onClick={fillFromGroup}>
                    Fill from practice group
                  </button>
                </div>
              ) : (
                // TODO: show "Fill from practice group" once this team has roster groups.
                null
              )}
            </div>
            <p className="sw-note">Assigning swimmers is optional. Unassigned timers still work.</p>

            <div className="sw-lineup">
              {laneNumbers.map((lane) => (
                <div key={lane} className="sw-lane">
                  <div className="sw-lane-label">Lane {lane}</div>
                  <div className="sw-lane-row" style={{ "--heats": heats }}>
                    {Array.from({ length: heats }, (_, i) => slotAt(lane, i + 1)).map((s) => (
                      <label key={s.key} className="sw-cell">
                        <span className="sw-cell-label">
                          Heat {s.heat} · goes at {formatOffset(s.offsetSec)}
                        </span>
                        <select
                          className="sw-input sw-select"
                          value={assignments[s.key] || ""}
                          onChange={(e) => dispatch({ type: "ASSIGN", key: s.key, swimmerId: e.target.value })}
                        >
                          <option value="">Unassigned</option>
                          {sortedRoster.map((sw) => (
                            <option key={sw._id} value={sw._id}>
                              {sw.lastName}, {sw.firstName}
                            </option>
                          ))}
                        </select>
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            <div className="sw-summary">
              <span>
                <strong>{summary.timers}</strong> timer{summary.timers === 1 ? "" : "s"} · last swimmer leaves at{" "}
                <strong>{formatOffset(summary.lastOffsetSec)}</strong>
              </span>
              <button type="button" className="sw-btn sw-btn--primary sw-btn--lg" onClick={goToTimer}>
                Go to timer
              </button>
            </div>
          </section>
        </div>
      )}

      {/* ───────────── Running ───────────── */}
      {phase === "running" && (
        <div className="sw-running">
          <div className="sw-control">
            <div className="sw-control-top">
              <div className="sw-clock" aria-label="Elapsed time">
                {formatRunning(masterElapsed(now, t0, ticking, stops))}
              </div>
              <div className="sw-status">{statusLine(now, t0, slots, stops, config.mode)}</div>
            </div>
            <div className="sw-control-btns">
              {t0 == null ? (
                <>
                  <button type="button" className="sw-btn sw-btn--start" {...press(start)}>
                    Start
                  </button>
                  <button type="button" className="sw-btn sw-btn--dark" onClick={() => dispatch({ type: "EDIT_SETUP" })}>
                    Edit setup
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="sw-btn sw-btn--dark"
                    disabled={!undoStack.length}
                    onClick={() => dispatch({ type: "UNDO" })}
                  >
                    Undo last stop
                  </button>
                  <button type="button" className="sw-btn sw-btn--dark" {...press((time) => dispatch({ type: "STOP_ALL", now: time }))}>
                    Stop all
                  </button>
                  {confirmReset ? (
                    <>
                      <button
                        type="button"
                        className="sw-btn sw-btn--danger"
                        onClick={() => {
                          setConfirmReset(false);
                          dispatch({ type: "RESET" });
                        }}
                      >
                        Tap again to reset
                      </button>
                      <button type="button" className="sw-btn sw-btn--dark" onClick={() => setConfirmReset(false)}>
                        Cancel
                      </button>
                    </>
                  ) : (
                    <button type="button" className="sw-btn sw-btn--dark" onClick={() => setConfirmReset(true)}>
                      Reset
                    </button>
                  )}
                  <button type="button" className="sw-btn sw-btn--light" onClick={() => dispatch({ type: "SHOW_RESULTS" })}>
                    Results
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="sw-lanes">
            {laneNumbers.map((lane) => (
              <div key={lane} className="sw-lane">
                <div className="sw-lane-label">Lane {lane}</div>
                <div className="sw-lane-row" style={{ "--heats": heats }}>
                  {Array.from({ length: heats }, (_, i) => slotAt(lane, i + 1)).map((s) => (
                    <Tile
                      key={s.key}
                      slot={s}
                      now={now}
                      t0={t0}
                      stopMs={stops[s.key]}
                      splitList={splits[s.key]}
                      showSplits={config.splits}
                      swimmer={swimmerNames[assignments[s.key]]}
                      onStop={(time) => stopSlot(s.key, time)}
                      onSplit={(time) => dispatch({ type: "SPLIT", key: s.key, now: time })}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ───────────── Results ───────────── */}
      {phase === "results" && (
        <div className="sw-results">
          <section className="sw-card">
            <div className="sw-card-head">
              <h2>{config.label ? `${config.label} results` : "Results"}</h2>
              <Segmented
                label="Sort"
                options={[
                  { value: "lane", label: "By lane" },
                  { value: "fastest", label: "Fastest first" },
                ]}
                value={sortBy}
                onChange={setSortBy}
              />
            </div>

            <div className="sw-stats">
              <Stat label="Timed" value={`${stats.timed} / ${stats.total}`} />
              <Stat
                label="Fastest"
                value={stats.fastest ? formatFinal(stats.fastest.timeMs) : "—"}
                sub={stats.fastest ? `Lane ${stats.fastest.lane} · heat ${stats.fastest.heat}` : null}
              />
              <Stat label="Average" value={stats.averageMs != null ? formatFinal(stats.averageMs) : "—"} />
              <Stat label="Spread" value={stats.spreadMs != null ? formatFinal(stats.spreadMs) : "—"} sub="slowest − fastest" />
            </div>

            <div className="sw-table-wrap">
              <table className="sw-table">
                <thead>
                  <tr>
                    <th>Place</th>
                    <th>Lane</th>
                    <th>Heat</th>
                    {anyAssigned && <th>Swimmer</th>}
                    <th>Left at</th>
                    <th>Time</th>
                    <th>Splits</th>
                  </tr>
                </thead>
                <tbody>
                  {sortedResults.map((r) => (
                    <tr key={r.key} className={r.timeMs == null ? "sw-untimed" : ""}>
                      <td>{r.place ?? "—"}</td>
                      <td>{r.lane}</td>
                      <td>{r.heat}</td>
                      {anyAssigned && <td>{r.swimmer || (r.swimmerId ? "(unknown)" : "")}</td>}
                      <td>{formatOffset(r.offsetSec)}</td>
                      <td className="sw-strong">{r.timeMs != null ? formatFinal(r.timeMs) : "NT"}</td>
                      <td className="sw-muted">{r.splitsMs.map(formatFinal).join(" / ")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="sw-actions">
              <button type="button" className="sw-btn" onClick={copyResults}>
                Copy results
              </button>
              <button type="button" className="sw-btn" onClick={downloadCsv}>
                Download CSV
              </button>
              <button
                type="button"
                className="sw-btn sw-btn--primary"
                onClick={() => {
                  unlockAudio();
                  dispatch({ type: "RUN_AGAIN" });
                }}
              >
                Run again
              </button>
              <button type="button" className="sw-btn" onClick={() => dispatch({ type: "EDIT_SETUP" })}>
                Edit setup
              </button>
              {stats.timed < stats.total && t0 != null && (
                <button type="button" className="sw-btn" onClick={() => dispatch({ type: "BACK_TO_TIMER" })}>
                  Back to timer
                </button>
              )}
              {/* TODO: enable once a PracticeTime collection exists (see PR notes for proposed schema). */}
              <button type="button" className="sw-btn" disabled title="Coming soon: needs a practice-times collection">
                Save to swimmer profiles
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

// Master clock: live while anything is still going; once all have finished, it
// freezes on the last stop instead of the last repaint.
function masterElapsed(now, t0, ticking, stops) {
  if (t0 == null) return 0;
  if (ticking) return now - t0;
  const last = Math.max(t0, ...Object.values(stops));
  return last - t0;
}

function Tile({ slot, now, t0, stopMs, splitList, showSplits, swimmer, onStop, onSplit }) {
  const status = slotStatus(now, t0, slot.offsetMs, stopMs);
  const start = t0 != null ? t0 + slot.offsetMs : 0;
  const lastSplit = splitList && splitList.length ? splitList[splitList.length - 1] - start : null;

  let main;
  let sub;
  if (status === "ready") {
    main = "Ready";
    sub = "Waiting for Start";
  } else if (status === "waiting") {
    main = `-${countdownSeconds(now, t0, slot.offsetMs)}s`;
    sub = "Waiting";
  } else if (status === "running") {
    main = formatRunning(now - start);
    sub = "Tap to stop";
  } else {
    main = formatFinal(swimmerTime(stopMs, t0, slot.offsetMs));
    sub = "Final";
  }

  // Taps only count on a running tile; the reducer ignores the rest too.
  const handlers = status === "running" ? press(onStop) : {};

  return (
    <div className="sw-tile-wrap">
      <div
        className={`sw-tile sw-tile--${status}`}
        role="button"
        tabIndex={status === "running" ? 0 : -1}
        aria-disabled={status !== "running"}
        aria-label={`Lane ${slot.lane} heat ${slot.heat}${swimmer ? `, ${swimmer}` : ""}: ${main}${status === "running" ? ", tap to stop" : ""}`}
        data-testid={`tile-${slot.key}`}
        data-status={status}
        {...handlers}
      >
        <span className="sw-tile-label">
          Heat {slot.heat} · {formatOffset(slot.offsetSec)} offset
        </span>
        {swimmer && <span className="sw-tile-swimmer">{swimmer}</span>}
        <span className="sw-tile-time">{main}</span>
        <span className="sw-tile-sub">
          {sub}
          {lastSplit != null && ` · split ${formatFinal(lastSplit)}`}
        </span>
      </div>
      {showSplits && (
        <button
          type="button"
          className="sw-split-btn"
          disabled={status !== "running"}
          aria-label={`Split lane ${slot.lane} heat ${slot.heat}`}
          {...(status === "running" ? press(onSplit) : {})}
        >
          Split{splitList && splitList.length ? ` (${splitList.length})` : ""}
        </button>
      )}
    </div>
  );
}
