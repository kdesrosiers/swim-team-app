import React, { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import toast from "react-hot-toast";
import { parseSwimTime } from "../utils/timeHelpers";
import { convertTime } from "../utils/swimTimeConversion";
import { listSwimmers } from "../api/swimmers";
import {
  COURSES,
  EVENT_DISTANCES,
  STROKES,
  SPLIT_CONFIG,
  ROUND_OPTIONS,
  unitFor,
  equivalentDistance,
  relativeWidths,
  formatRaceTime,
  formatInterval,
  solvePace,
  paceBreakdown,
  projectTimes,
  computeSendoffs,
  buildPracticeLine,
  computeSplits,
  findBestTime,
  computeCss,
  cssZones,
} from "../utils/paceMath";
import "./PaceCalculator.css";

const TABS = [
  { id: "pace", label: "Pace" },
  { id: "sendoffs", label: "Send-offs" },
  { id: "splits", label: "Race Splits" },
  { id: "zones", label: "Training Zones" },
];

const STORAGE_COURSE = "paceCalc.course";
const STORAGE_TAB = "paceCalc.tab";

// localStorage can throw (private mode, blocked storage) — never let it break the page.
function readStored(key, allowed, fallback) {
  try {
    const v = window.localStorage.getItem(key);
    return allowed.includes(v) ? v : fallback;
  } catch {
    return fallback;
  }
}
function writeStored(key, value) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // ignore
  }
}

// Clipboard API needs a secure context; plain http on a phone over the LAN
// doesn't have one, so fall back to a hidden textarea + execCommand.
async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to the legacy path
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

const toNum = (s) => (String(s).trim() === "" ? NaN : Number(s));

// ── Small building blocks ────────────────────────────────────────────────────

function Segmented({ options, value, onChange, label, size }) {
  return (
    <div className={`pc-seg${size === "sm" ? " pc-seg--sm" : ""}`} role="group" aria-label={label}>
      {options.map((o) => {
        const v = typeof o === "object" ? o.value : o;
        const text = typeof o === "object" ? o.label : o;
        return (
          <button
            key={String(v)}
            type="button"
            className={`pc-seg-btn${value === v ? " active" : ""}`}
            aria-pressed={value === v}
            onClick={() => onChange(v)}
          >
            {text}
          </button>
        );
      })}
    </div>
  );
}

function TimeField({ label, value, onChange, placeholder, help }) {
  const invalid = value.trim() !== "" && parseSwimTime(value) == null;
  return (
    <label className="pc-field">
      <span className="pc-label">{label}</span>
      <input
        className={`pc-input${invalid ? " invalid" : ""}`}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
      {invalid ? <span className="pc-help pc-help--error">— not a valid time</span> : help && <span className="pc-help">{help}</span>}
    </label>
  );
}

function NumberField({ label, value, onChange, placeholder, inputMode = "numeric", suffix }) {
  return (
    <label className="pc-field">
      <span className="pc-label">{label}</span>
      <div className="pc-input-wrap">
        <input
          className="pc-input"
          type="text"
          inputMode={inputMode}
          autoComplete="off"
          value={value}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
        />
        {suffix && <span className="pc-suffix">{suffix}</span>}
      </div>
    </label>
  );
}

function SolvedField({ label, value }) {
  return (
    <div className="pc-field">
      <span className="pc-label">{label}</span>
      <div className="pc-solved" aria-live="polite">{value}</div>
    </div>
  );
}

function Stat({ label, value, big }) {
  return (
    <div className={`pc-stat${big ? " pc-stat--big" : ""}`}>
      <span className="pc-stat-value">{value}</span>
      <span className="pc-stat-label">{label}</span>
    </div>
  );
}

// ── Page ─────────────────────────────────────────────────────────────────────

export default function PaceCalculator() {
  // Lazy initializers run once on mount, so localStorage is read only once.
  const [course, setCourse] = useState(() => readStored(STORAGE_COURSE, COURSES, "SCY"));
  const [tab, setTab] = useState(() => readStored(STORAGE_TAB, TABS.map((t) => t.id), "pace"));

  useEffect(() => writeStored(STORAGE_COURSE, course), [course]);
  useEffect(() => writeStored(STORAGE_TAB, tab), [tab]);

  const unit = unitFor(course);

  // ── Tab 1: Pace ──
  const [solveFor, setSolveFor] = useState("pace");
  const [paceTime, setPaceTime] = useState("5:45.00");
  const [paceDist, setPaceDist] = useState("500");
  const [pacePace, setPacePace] = useState("1:10");

  const paceResult = useMemo(
    () =>
      solvePace({
        solveFor,
        timeSec: parseSwimTime(paceTime),
        distance: toNum(paceDist),
        paceSec: parseSwimTime(pacePace),
      }),
    [solveFor, paceTime, paceDist, pacePace]
  );
  const breakdown = useMemo(() => paceBreakdown(paceResult?.paceSec, course), [paceResult, course]);
  const projections = useMemo(() => projectTimes(paceResult?.paceSec, course), [paceResult, course]);

  // ── Tab 2: Send-offs ──
  const [reps, setReps] = useState("10");
  const [setDist, setSetDist] = useState("125");
  const [basePace, setBasePace] = useState("1:10");
  const [rest, setRest] = useState(":10");
  const [step, setStep] = useState("5");
  const [lanes, setLanes] = useState(4);
  const [roundTo, setRoundTo] = useState(5);

  const sendoffRows = useMemo(
    () =>
      computeSendoffs({
        reps: toNum(reps),
        distance: toNum(setDist),
        basePaceSec: parseSwimTime(basePace),
        restSec: rest.trim() === "" ? 0 : parseSwimTime(rest),
        stepSec: step.trim() === "" ? 0 : toNum(step),
        lanes,
        roundTo,
      }),
    [reps, setDist, basePace, rest, step, lanes, roundTo]
  );
  const practiceLine = useMemo(
    () => buildPracticeLine(toNum(reps), toNum(setDist), sendoffRows),
    [reps, setDist, sendoffRows]
  );

  async function handleCopyLine() {
    if (!practiceLine) return;
    if (await copyText(practiceLine)) toast.success("Copied: " + practiceLine);
    else toast.error("Couldn't copy. Select the line and copy it manually.");
  }

  // The Practice Builder only accepts whole practices via router state today,
  // so "Add to practice" copies the line for now (see summary for what it'd take).
  async function handleAddToPractice() {
    if (!practiceLine) return;
    if (await copyText(practiceLine)) toast.success("Line copied. Paste it into a Practice Builder section.");
    else toast.error("Couldn't copy. Select the line and copy it manually.");
  }

  // ── Tab 3: Race Splits ──
  const [stroke, setStroke] = useState("Free");
  const [splitDist, setSplitDist] = useState(200);
  const [goal, setGoal] = useState("1:52.00");
  const [strategy, setStrategy] = useState("even");
  const [dive, setDive] = useState(true);

  const [swimmers, setSwimmers] = useState(null); // null = not loaded yet
  const [swimmerId, setSwimmerId] = useState("");
  const [loaded, setLoaded] = useState(null); // { key, goal, converted, fromCourse }

  // Fetch the roster the first time the Race Splits tab is opened.
  useEffect(() => {
    if (tab !== "splits" || swimmers !== null) return;
    let cancelled = false;
    listSwimmers({ active: true })
      .then((list) => !cancelled && setSwimmers(Array.isArray(list) ? list : []))
      .catch(() => !cancelled && setSwimmers([]));
    return () => {
      cancelled = true;
    };
  }, [tab, swimmers]);

  function handleCourseChange(next) {
    setCourse(next);
    setSplitDist((d) => equivalentDistance(d, next));
  }

  function handleLoadBest() {
    const swimmer = swimmers?.find((s) => s._id === swimmerId);
    if (!swimmer) return;
    const found = findBestTime(swimmer, stroke, splitDist, course, convertTime, parseSwimTime);
    if (!found) {
      toast.error(`No ${splitDist} ${stroke} time for ${swimmer.firstName}`);
      setLoaded(null);
      return;
    }
    const text = formatRaceTime(found.timeSec);
    setGoal(text);
    setLoaded({ key: `${stroke}|${splitDist}|${course}`, goal: text, ...found });
  }

  // Only show the "converted" badge while the loaded time is still in the box.
  const loadedBadge =
    loaded && loaded.key === `${stroke}|${splitDist}|${course}` && loaded.goal === goal ? loaded : null;

  const splitResult = useMemo(
    () => computeSplits({ goalSec: parseSwimTime(goal), distance: splitDist, strategy, dive }),
    [goal, splitDist, strategy, dive]
  );
  const barWidths = useMemo(
    () => (splitResult ? relativeWidths(splitResult.splits.map((s) => s.split)) : []),
    [splitResult]
  );

  // ── Tab 4: Training Zones ──
  const [t400, setT400] = useState("");
  const [t200, setT200] = useState("");
  const t400Sec = parseSwimTime(t400);
  const t200Sec = parseSwimTime(t200);
  const css = useMemo(() => computeCss(t400Sec, t200Sec), [t400Sec, t200Sec]);
  const zones = useMemo(() => cssZones(css), [css]);
  const cssOrderError = t400Sec != null && t200Sec != null && t400Sec <= t200Sec;

  function buildSendoffsFromZone(zone) {
    setBasePace(formatRaceTime(zone.paceSec));
    setTab("sendoffs");
    toast.success(`Lane 1 set to ${zone.id} pace (${formatRaceTime(zone.paceSec)})`);
  }

  const distances = EVENT_DISTANCES[course];

  return (
    <div className="pc-page">
      <header className="pc-header">
        <div>
          <nav className="pc-breadcrumb" aria-label="Breadcrumb">
            <Link to="/home/coaches">Coaches Tools</Link>
            <span aria-hidden="true"> / </span>
            <span>Pace Calculator</span>
          </nav>
          <h1>Pace Calculator</h1>
          <p className="pc-subtitle">Paces, send-offs, race splits and training zones</p>
        </div>
        <div className="pc-course">
          <span className="pc-label">Course</span>
          <Segmented options={COURSES} value={course} onChange={handleCourseChange} label="Course" />
        </div>
      </header>

      <div className="pc-tabs" role="tablist" aria-label="Calculator">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            className={`pc-tab${tab === t.id ? " active" : ""}`}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* ───────────── Pace ───────────── */}
      {tab === "pace" && (
        <div className="pc-grid" role="tabpanel">
          <section className="pc-card">
            <h2>Inputs</h2>
            <div className="pc-field">
              <span className="pc-label">Solve for</span>
              <Segmented
                options={[
                  { value: "pace", label: "Pace" },
                  { value: "time", label: "Time" },
                  { value: "distance", label: "Distance" },
                ]}
                value={solveFor}
                onChange={setSolveFor}
                label="Solve for"
              />
            </div>

            {solveFor === "distance" ? (
              <SolvedField
                label={`Distance (${unit})`}
                value={paceResult ? `${Math.round(paceResult.distance * 10) / 10} ${unit}` : "—"}
              />
            ) : (
              <NumberField label={`Distance (${unit})`} value={paceDist} onChange={setPaceDist} placeholder="500" suffix={unit} />
            )}

            {solveFor === "time" ? (
              <SolvedField label="Time" value={formatRaceTime(paceResult?.timeSec)} />
            ) : (
              <TimeField label="Time" value={paceTime} onChange={setPaceTime} placeholder="5:45.00" />
            )}

            {solveFor === "pace" ? (
              <SolvedField label={`Pace /100 ${unit}`} value={formatRaceTime(paceResult?.paceSec)} />
            ) : (
              <TimeField label={`Pace /100 ${unit}`} value={pacePace} onChange={setPacePace} placeholder="1:10" />
            )}
          </section>

          <section className="pc-card">
            <h2>Results</h2>
            {breakdown ? (
              <>
                <div className="pc-stats">
                  <Stat big label={`per 100 ${unit}`} value={formatRaceTime(breakdown.per100)} />
                  <Stat label={`per 50 ${unit}`} value={formatRaceTime(breakdown.per50)} />
                  <Stat label={`per length (${breakdown.lengthSize} ${unit})`} value={formatRaceTime(breakdown.perLength)} />
                  <Stat label="speed" value={`${breakdown.speed.toFixed(2)} ${unit}/s`} />
                </div>
                <h3>At this pace</h3>
                <p className="pc-note">Straight-line projection with no dive or fatigue adjustment.</p>
                <div className="pc-proj-grid">
                  {projections.map((p) => (
                    <div key={p.distance} className="pc-proj">
                      <span className="pc-proj-dist">{p.distance} {unit}</span>
                      <span className="pc-proj-time">{formatRaceTime(p.timeSec)}</span>
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <p className="pc-empty">Enter the two known values to see results.</p>
            )}
          </section>
        </div>
      )}

      {/* ───────────── Send-offs ───────────── */}
      {tab === "sendoffs" && (
        <div className="pc-grid" role="tabpanel">
          <section className="pc-card">
            <h2>Set</h2>
            <div className="pc-row">
              <NumberField label="Reps" value={reps} onChange={setReps} placeholder="10" />
              <NumberField label={`Distance (${unit})`} value={setDist} onChange={setSetDist} placeholder="100" suffix={unit} />
            </div>
            <div className="pc-row">
              <TimeField label={`Lane 1 pace /100`} value={basePace} onChange={setBasePace} placeholder="1:10" />
              <TimeField label="Rest per rep" value={rest} onChange={setRest} placeholder=":10" />
            </div>
            <NumberField
              label="Each lane slower by (sec /100)"
              value={step}
              onChange={setStep}
              inputMode="decimal"
              placeholder="5"
              suffix="s"
            />
            <div className="pc-field">
              <span className="pc-label">Lanes</span>
              <Segmented options={[2, 3, 4, 5, 6]} value={lanes} onChange={setLanes} label="Lanes" />
            </div>
            <div className="pc-field">
              <span className="pc-label">Round send-offs up to</span>
              <Segmented options={ROUND_OPTIONS} value={roundTo} onChange={setRoundTo} label="Round send-offs" />
            </div>
          </section>

          <section className="pc-card">
            <h2>Send-offs by lane</h2>
            {sendoffRows.length > 0 ? (
              <>
                <div className="pc-table-wrap">
                  <table className="pc-table">
                    <thead>
                      <tr>
                        <th>Lane</th>
                        <th>Pace /100</th>
                        <th>Swim</th>
                        <th>Send-off</th>
                        <th>Rest</th>
                        <th>Set total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sendoffRows.map((r) => (
                        <tr key={r.lane}>
                          <td>{r.lane}</td>
                          <td>{formatRaceTime(r.paceSec)}</td>
                          <td>{formatRaceTime(r.swimSec)}</td>
                          <td className="pc-strong">{formatInterval(r.sendoffSec)}</td>
                          <td>{formatRaceTime(r.restSec)}</td>
                          <td>{formatInterval(r.totalSec)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="pc-line">
                  <span className="pc-label">Practice Builder line</span>
                  <code className="pc-line-text">{practiceLine}</code>
                  <div className="pc-actions">
                    <button type="button" className="pc-btn pc-btn--primary" onClick={handleCopyLine}>Copy line</button>
                    <button type="button" className="pc-btn" onClick={handleAddToPractice}>Add to practice</button>
                  </div>
                </div>
              </>
            ) : (
              <p className="pc-empty">Enter reps, distance and a Lane 1 pace.</p>
            )}
          </section>
        </div>
      )}

      {/* ───────────── Race Splits ───────────── */}
      {tab === "splits" && (
        <div className="pc-grid" role="tabpanel">
          <section className="pc-card">
            <h2>Race</h2>

            {swimmers && swimmers.length > 0 && (
              <div className="pc-field">
                <span className="pc-label">Load best time (optional)</span>
                <div className="pc-inline">
                  <select className="pc-input" value={swimmerId} onChange={(e) => setSwimmerId(e.target.value)}>
                    <option value="">Choose swimmer…</option>
                    {swimmers.map((s) => (
                      <option key={s._id} value={s._id}>
                        {s.lastName}, {s.firstName}
                      </option>
                    ))}
                  </select>
                  <button type="button" className="pc-btn" disabled={!swimmerId} onClick={handleLoadBest}>
                    Load
                  </button>
                </div>
              </div>
            )}

            <div className="pc-field">
              <span className="pc-label">Stroke</span>
              <Segmented options={STROKES} value={stroke} onChange={setStroke} label="Stroke" size="sm" />
            </div>
            <div className="pc-field">
              <span className="pc-label">Distance ({unit})</span>
              <Segmented options={distances} value={splitDist} onChange={setSplitDist} label="Distance" size="sm" />
            </div>
            <TimeField
              label="Goal time"
              value={goal}
              onChange={setGoal}
              placeholder="1:52.00"
            />
            {loadedBadge?.converted && (
              <span className="pc-badge">converted from {loadedBadge.fromCourse}</span>
            )}
            <div className="pc-field">
              <span className="pc-label">Strategy</span>
              <Segmented
                options={Object.entries(SPLIT_CONFIG.strategies).map(([value, s]) => ({ value, label: s.label }))}
                value={strategy}
                onChange={setStrategy}
                label="Strategy"
                size="sm"
              />
            </div>
            <label className="pc-check">
              <input type="checkbox" checked={dive} onChange={(e) => setDive(e.target.checked)} />
              <span>Dive start</span>
            </label>
          </section>

          <section className="pc-card">
            <h2>Splits per 50</h2>
            {splitResult ? (
              <>
                <div className="pc-stats">
                  <Stat label="avg per 50" value={formatRaceTime(splitResult.avg)} />
                  <Stat label="front half" value={formatRaceTime(splitResult.front)} />
                  <Stat label="back half" value={formatRaceTime(splitResult.back)} />
                  <Stat
                    label="differential"
                    value={
                      splitResult.diff == null
                        ? "—"
                        : `${splitResult.diff > 0 ? "+" : splitResult.diff < 0 ? "−" : "±"}${formatRaceTime(Math.abs(splitResult.diff))}`
                    }
                  />
                </div>
                <div className="pc-table-wrap">
                  <table className="pc-table">
                    <thead>
                      <tr>
                        <th>At</th>
                        <th>Split</th>
                        <th>Cumulative</th>
                        <th className="pc-bar-col">Pace</th>
                      </tr>
                    </thead>
                    <tbody>
                      {splitResult.splits.map((s, i) => (
                        <tr key={s.at}>
                          <td>{s.at}</td>
                          <td className="pc-strong">{formatRaceTime(s.split)}</td>
                          <td>{formatRaceTime(s.cumulative)}</td>
                          <td className="pc-bar-col">
                            <div className="pc-bar">
                              <div className="pc-bar-fill" style={{ width: `${barWidths[i] * 100}%` }} />
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            ) : (
              <p className="pc-empty">Enter a goal time.</p>
            )}
          </section>
        </div>
      )}

      {/* ───────────── Training Zones ───────────── */}
      {tab === "zones" && (
        <div className="pc-grid" role="tabpanel">
          <section className="pc-card">
            <h2>CSS test</h2>
            <p className="pc-note">
              Swim an all-out 400, rest about 5 minutes, then swim an all-out 200. Use the same course for both.
            </p>
            <TimeField label="400 time" value={t400} onChange={setT400} placeholder="4:40.0" />
            <TimeField label="200 time" value={t200} onChange={setT200} placeholder="2:12.0" />
            {cssOrderError && <p className="pc-help pc-help--error">The 400 time must be slower than the 200 time.</p>}
            {/* TODO: enable once Swimmer has a `css` field (see PR notes for proposed schema). */}
            <button type="button" className="pc-btn" disabled title="Coming soon: needs a swimmer profile field">
              Save CSS to swimmer profile
            </button>
          </section>

          <section className="pc-card">
            <h2>Training zones</h2>
            {css ? (
              <>
                <div className="pc-stats">
                  <Stat big label={`CSS per 100 ${unit}`} value={formatRaceTime(css)} />
                </div>
                <div className="pc-table-wrap">
                  <table className="pc-table">
                    <thead>
                      <tr>
                        <th>Zone</th>
                        <th>Name</th>
                        <th>Use</th>
                        <th>% CSS</th>
                        <th>Pace /100</th>
                        <th></th>
                      </tr>
                    </thead>
                    <tbody>
                      {zones.map((z) => (
                        <tr key={z.id}>
                          <td className="pc-strong">{z.id}</td>
                          <td>{z.name}</td>
                          <td className="pc-muted">{z.use}</td>
                          <td>{z.percent}%</td>
                          <td className="pc-strong">{formatRaceTime(z.paceSec)}</td>
                          <td>
                            <button type="button" className="pc-btn pc-btn--sm" onClick={() => buildSendoffsFromZone(z)}>
                              Build send-offs
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            ) : (
              <p className="pc-empty">Enter both test times to see zones.</p>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
