// src/pages/TeamSetup.jsx
// Step-by-step team setup for head coaches: team basics → roster groups →
// first season & practice schedule → default warmups → coach accounts → done.
// Each step saves immediately and records team.onboarding.step, so leaving and
// coming back resumes where the coach left off. Users without a team (e.g.
// removed from one) first create a team here.
import React, { useEffect, useState } from "react";
import { Navigate, useNavigate, useSearchParams } from "react-router-dom";
import toast from "react-hot-toast";
import { useAuth } from "../context/AuthContext";
import {
  getTeam, updateTeam, createTeam, listLocations, createLocation, updateLocation,
} from "../api/team";
import { listRosterGroups, updateRosterGroup } from "../api/swimmers";
import { getSeasons, updateSeasons } from "../api/seasons";
import RosterGroupEditor from "../components/RosterGroupEditor";
import SeasonScheduleGrid, { DOW } from "../components/SeasonScheduleGrid";
import MemberManager from "../components/MemberManager";
import "./ConfigMaintenance.css";
import "./TeamSettings.css";

const STEPS = [
  { key: "basics", label: "Team" },
  { key: "groups", label: "Roster Groups" },
  { key: "schedule", label: "Season & Schedule" },
  { key: "warmups", label: "Warmups" },
  { key: "coaches", label: "Coaches" },
  { key: "done", label: "Done" },
];

const GROUP_SUGGESTIONS = ["8 & Under", "9-10", "11-12", "13-14", "Junior", "Senior", "National", "Masters"];
const TIME_RE = /^\d{1,2}:\d{2}$/;

function ymd(date) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function suggestedSeason() {
  const now = new Date();
  // Fall–spring seasons are the norm: Aug onward starts "YYYY–YY", earlier months a spring/summer season
  const y = now.getFullYear();
  const title = now.getMonth() >= 7 ? `${y}–${String(y + 1).slice(2)} Season` : `${y} Spring/Summer`;
  const end = new Date(now);
  end.setMonth(end.getMonth() + 6);
  return { id: "", title, startDate: ymd(now), endDate: ymd(end), schedule: {} };
}

export default function TeamSetup() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { user, setSession, refresh, logout } = useAuth();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [stepIdx, setStepIdx] = useState(0);
  const [team, setTeam] = useState(null);
  const [basics, setBasics] = useState({ name: "", abbreviation: "", defaultPool: "SCM" });
  const [location, setLocation] = useState({ _id: null, name: "", address: "", poolType: "" });
  const [groups, setGroups] = useState([]);
  const [seasons, setSeasons] = useState([]);
  const [season, setSeason] = useState(suggestedSeason);
  const [newTeam, setNewTeam] = useState({ name: "", abbreviation: "" });

  const hasTeam = !!user?.team;

  useEffect(() => {
    if (!hasTeam || user?.role !== "head_coach") {
      setLoading(false);
      return;
    }
    (async () => {
      try {
        const [t, g, s, locs] = await Promise.all([getTeam(), listRosterGroups(), getSeasons(), listLocations()]);
        setTeam(t);
        setBasics({ name: t.name || "", abbreviation: t.abbreviation || "", defaultPool: t.settings?.defaultPool || "SCM" });
        setGroups(g);
        setSeasons(s.seasons || []);
        // Edit the most recent season if one exists, otherwise propose a new one
        const latest = (s.seasons || [])[s.seasons.length - 1];
        if (latest) setSeason({ ...latest, schedule: latest.schedule || {} });
        if (locs[0]) setLocation({ _id: locs[0]._id, name: locs[0].name || "", address: locs[0].address || "", poolType: locs[0].poolType || "" });

        const resumeAt = params.get("step") || (t.onboardingCompleted ? "basics" : t.onboardingStep);
        const idx = STEPS.findIndex((st) => st.key === resumeAt);
        setStepIdx(idx >= 0 ? idx : 0);
      } catch (e) {
        toast.error(e.message || "Failed to load team setup");
      } finally {
        setLoading(false);
      }
    })();
  }, [hasTeam, user?.role, params]);

  if (!user) return <Navigate to="/login" replace />;
  if (user.mustChangePassword) return <Navigate to="/change-password" replace />;
  if (hasTeam && user.role !== "head_coach") {
    return <Navigate to={user.team.onboardingCompleted ? "/home" : "/waiting"} replace />;
  }

  const step = STEPS[stepIdx].key;

  async function goTo(idx) {
    setStepIdx(idx);
    if (!team?.onboardingCompleted) {
      try {
        const t = await updateTeam({ onboarding: { step: STEPS[idx].key } });
        setTeam(t);
      } catch { /* progress marker only */ }
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  /** Run a save for the current step, then advance. */
  async function saveAndNext(saveFn) {
    setSaving(true);
    try {
      if (saveFn && (await saveFn()) === false) return;
      await goTo(stepIdx + 1);
    } catch (e) {
      toast.error(e.message || "Failed to save");
    } finally {
      setSaving(false);
    }
  }

  // ── Step savers ──────────────────────────────────────────────────────────
  async function saveBasics() {
    if (!basics.name.trim()) {
      toast.error("Team name is required");
      return false;
    }
    const t = await updateTeam({
      name: basics.name.trim(),
      abbreviation: basics.abbreviation.trim(),
      settings: { defaultPool: basics.defaultPool },
    });
    setTeam(t);
    if (location.name.trim()) {
      const payload = { name: location.name.trim(), address: location.address, poolType: location.poolType || undefined };
      const saved = location._id ? await updateLocation(location._id, payload) : await createLocation(payload);
      setLocation((l) => ({ ...l, _id: saved._id }));
    }
    // Keep the header/team name in sync
    await refresh();
  }

  async function saveGroups() {
    if (groups.length === 0) {
      toast.error("Add at least one roster group");
      return false;
    }
    if (!team?.settings?.defaultRosterGroup || !groups.some((g) => g._id === team.settings.defaultRosterGroup)) {
      setTeam(await updateTeam({ settings: { defaultRosterGroup: groups[0]._id } }));
    }
  }

  async function saveSchedule() {
    if (!season.title.trim() || !season.startDate || !season.endDate) {
      toast.error("Season title, start date and end date are required");
      return false;
    }
    if (season.endDate < season.startDate) {
      toast.error("End date must be after start date");
      return false;
    }
    for (const [roster, row] of Object.entries(season.schedule || {})) {
      for (const d of DOW) {
        const v = (row[d] || "").trim();
        if (v && v.toUpperCase() !== "OFF" && !TIME_RE.test(v)) {
          toast.error(`${roster} ${d}: use 24-hour HH:MM (e.g. 17:30) or leave blank`);
          return false;
        }
      }
    }
    const others = seasons.filter((s) => s.id !== season.id);
    const saved = await updateSeasons({ seasons: [...others, season] });
    setSeasons(saved.seasons);
    // Keep editing the saved copy (it now has a server id)
    const mine = saved.seasons.find((s) => s.id === season.id)
      || saved.seasons.find((s) => s.title === season.title.trim() && s.startDate === season.startDate);
    if (mine) setSeason(mine);
  }

  async function saveWarmup(group, warmup) {
    if (warmup === (group.warmup || "")) return;
    try {
      const updated = await updateRosterGroup(group._id, { warmup });
      setGroups((gs) => gs.map((g) => (g._id === updated._id ? updated : g)));
    } catch (e) {
      toast.error(e.message || "Failed to save warmup");
    }
  }

  async function finish() {
    setSaving(true);
    try {
      await updateTeam({ onboarding: { completed: true, step: "done" } });
      await refresh();
      toast.success("Team setup complete!");
      navigate("/home/builder");
    } catch (e) {
      toast.error(e.message || "Failed to finish setup");
    } finally {
      setSaving(false);
    }
  }

  async function handleCreateTeam(e) {
    e.preventDefault();
    setSaving(true);
    try {
      const data = await createTeam(newTeam.name.trim(), newTeam.abbreviation.trim());
      setSession(data);
      setLoading(true); // effect reloads now that the user has a team
    } catch (err) {
      toast.error(err.message || "Failed to create team");
    } finally {
      setSaving(false);
    }
  }

  const footer = (
    <div className="setup-footer">
      <button onClick={() => { logout(); navigate("/login"); }}>Sign out</button>
    </div>
  );

  // ── No team: create one first ───────────────────────────────────────────
  if (!hasTeam) {
    return (
      <div className="setup-page">
        <div className="setup-container" style={{ maxWidth: 560 }}>
          <div className="setup-header">
            <h1>Create Your Team</h1>
            <p>Your account isn't on a team. Create a new team (you'll be its head coach), or ask a head coach to add you to theirs.</p>
          </div>
          <form className="setup-card" onSubmit={handleCreateTeam}>
            <div className="setup-form-grid">
              <div className="form-group">
                <label>Team name *</label>
                <input className="form-input" value={newTeam.name} required maxLength={200}
                  onChange={(e) => setNewTeam({ ...newTeam, name: e.target.value })} placeholder="e.g., Ocean Waves SC" />
              </div>
              <div className="form-group">
                <label>Abbreviation</label>
                <input className="form-input" value={newTeam.abbreviation} maxLength={10}
                  onChange={(e) => setNewTeam({ ...newTeam, abbreviation: e.target.value })} placeholder="e.g., OWSC" />
              </div>
            </div>
            <div className="setup-nav">
              <div className="setup-nav-right">
                <button type="submit" className="config-btn save" disabled={saving || !newTeam.name.trim()}>
                  {saving ? "Creating..." : "Create team →"}
                </button>
              </div>
            </div>
          </form>
          {footer}
        </div>
      </div>
    );
  }

  if (loading) {
    return <div className="setup-page"><div className="setup-container"><p>Loading team setup…</p></div></div>;
  }

  const rosterNames = groups.filter((g) => g.isActive !== false).map((g) => g.name);
  const scheduledCount = Object.values(season.schedule || {})
    .reduce((n, row) => n + DOW.filter((d) => row[d] && row[d] !== "OFF" && row[d].trim()).length, 0);

  return (
    <div className="setup-page">
      <div className="setup-container">
        <div className="setup-header">
          <h1>{team?.onboardingCompleted ? "Team Setup" : `Welcome, ${user.firstName}! Let's set up ${team?.name || "your team"}`}</h1>
          <p>A few quick steps before you start building practices. You can change any of this later under Configuration.</p>
        </div>

        <ol className="setup-steps">
          {STEPS.map((s, i) => (
            <li key={s.key} className={`setup-step ${i < stepIdx ? "is-done" : ""} ${i === stepIdx ? "is-current" : ""}`}>
              <span className="setup-step-num">{i < stepIdx ? "✓" : i + 1}</span>
              {s.label}
            </li>
          ))}
        </ol>

        <div className="setup-card">
          {step === "basics" && (
            <>
              <h2>Team details</h2>
              <p className="setup-intro">The default pool is used when a practice date falls outside any season.</p>
              <div className="setup-form-grid">
                <div className="form-group">
                  <label>Team name *</label>
                  <input className="form-input" value={basics.name} maxLength={200}
                    onChange={(e) => setBasics({ ...basics, name: e.target.value })} />
                </div>
                <div className="form-group">
                  <label>Abbreviation</label>
                  <input className="form-input" value={basics.abbreviation} maxLength={10}
                    onChange={(e) => setBasics({ ...basics, abbreviation: e.target.value })} />
                </div>
                <div className="form-group">
                  <label>Default pool</label>
                  <select className="form-input" value={basics.defaultPool}
                    onChange={(e) => setBasics({ ...basics, defaultPool: e.target.value })}>
                    <option value="SCY">SCY — Short Course Yards</option>
                    <option value="SCM">SCM — Short Course Meters</option>
                    <option value="LCM">LCM — Long Course Meters</option>
                  </select>
                </div>
              </div>
              <fieldset className="setup-fieldset">
                <legend>Home pool (optional)</legend>
                <div className="setup-form-grid">
                  <div className="form-group">
                    <label>Facility name</label>
                    <input className="form-input" value={location.name} maxLength={100} placeholder="e.g., Westside Aquatic Center"
                      onChange={(e) => setLocation({ ...location, name: e.target.value })} />
                  </div>
                  <div className="form-group">
                    <label>Address</label>
                    <input className="form-input" value={location.address} maxLength={200}
                      onChange={(e) => setLocation({ ...location, address: e.target.value })} />
                  </div>
                  <div className="form-group">
                    <label>Pool length</label>
                    <select className="form-input" value={location.poolType}
                      onChange={(e) => setLocation({ ...location, poolType: e.target.value })}>
                      <option value="">--</option>
                      <option value="25Y">25 yards</option>
                      <option value="25M">25 meters</option>
                      <option value="50M">50 meters</option>
                      <option value="Other">Other</option>
                    </select>
                  </div>
                </div>
              </fieldset>
            </>
          )}

          {step === "groups" && (
            <>
              <h2>Roster groups</h2>
              <p className="setup-intro">
                Add the training groups on your team. Practices, schedules and swimmers are organized by group.
                The team default is preselected in the Practice Builder; each coach can also pick their own default in Settings.
              </p>
              <RosterGroupEditor
                groups={groups}
                onGroupsChange={setGroups}
                defaultGroupId={team?.settings?.defaultRosterGroup}
                onDefaultChange={async (id) => setTeam(await updateTeam({ settings: { defaultRosterGroup: id } }))}
                suggestions={GROUP_SUGGESTIONS}
              />
            </>
          )}

          {step === "schedule" && (
            <>
              <h2>Season & practice schedule</h2>
              <p className="setup-intro">
                Enter each group's practice start times (24-hour, e.g. 17:30) and leave off-days blank.
                The Practice Builder uses this to fill in the start time and pool automatically.
              </p>
              <div className="season-info-row">
                <div className="form-group">
                  <label>Season title *</label>
                  <input className="form-input" value={season.title} maxLength={100}
                    onChange={(e) => setSeason({ ...season, title: e.target.value })} />
                </div>
                <div className="form-group">
                  <label>Start date *</label>
                  <input type="date" className="form-input" value={season.startDate}
                    onChange={(e) => setSeason({ ...season, startDate: e.target.value })} />
                </div>
                <div className="form-group">
                  <label>End date *</label>
                  <input type="date" className="form-input" value={season.endDate}
                    onChange={(e) => setSeason({ ...season, endDate: e.target.value })} />
                </div>
              </div>
              <div className="season-schedule-section">
                <SeasonScheduleGrid
                  rosters={rosterNames}
                  schedule={season.schedule}
                  onChange={(schedule) => setSeason({ ...season, schedule })}
                />
              </div>
            </>
          )}

          {step === "warmups" && (
            <>
              <h2>Default warmups (optional)</h2>
              <p className="setup-intro">A group's warmup is pre-filled when a coach starts a new practice for that group.</p>
              {groups.map((g) => (
                <div key={g._id} className="roster-field">
                  <label>{g.name}</label>
                  <textarea
                    className="warmup-textarea"
                    rows={3}
                    defaultValue={g.warmup || ""}
                    placeholder={"e.g. 400 swim\n4 x 100 K/S/D/S @ 2:00"}
                    onBlur={(e) => saveWarmup(g, e.target.value)}
                  />
                </div>
              ))}
            </>
          )}

          {step === "coaches" && (
            <>
              <h2>Add your coaches (optional)</h2>
              <p className="setup-intro">
                Create accounts for assistant coaches. Each gets a temporary password to share with them;
                they'll choose their own when they first sign in. You can add more later under Team & Coaches.
              </p>
              <MemberManager currentUserId={user._id} />
            </>
          )}

          {step === "done" && (
            <div className="setup-done">
              <div className="setup-done-icon">🏁</div>
              <h2>{team?.name} is ready</h2>
              <dl className="setup-summary">
                <dt>Roster groups</dt><dd>{groups.length}</dd>
                <dt>Season</dt><dd>{season.title} ({season.startDate} → {season.endDate})</dd>
                <dt>Scheduled practices / week</dt><dd>{scheduledCount}</dd>
                <dt>Default pool</dt><dd>{basics.defaultPool}</dd>
              </dl>
            </div>
          )}

          <div className="setup-nav">
            {stepIdx > 0 && (
              <button className="setup-link-btn" onClick={() => goTo(stepIdx - 1)} disabled={saving}>← Back</button>
            )}
            <div className="setup-nav-right">
              {(step === "warmups" || step === "coaches") && (
                <button className="setup-link-btn" onClick={() => goTo(stepIdx + 1)} disabled={saving}>Skip</button>
              )}
              {step === "basics" && (
                <button className="config-btn save" onClick={() => saveAndNext(saveBasics)} disabled={saving}>Continue →</button>
              )}
              {step === "groups" && (
                <button className="config-btn save" onClick={() => saveAndNext(saveGroups)} disabled={saving || groups.length === 0}>Continue →</button>
              )}
              {step === "schedule" && (
                <button className="config-btn save" onClick={() => saveAndNext(saveSchedule)} disabled={saving}>Save & continue →</button>
              )}
              {(step === "warmups" || step === "coaches") && (
                <button className="config-btn save" onClick={() => saveAndNext()} disabled={saving}>Continue →</button>
              )}
              {step === "done" && (
                <button className="config-btn save" onClick={finish} disabled={saving}>
                  {saving ? "Finishing..." : "Start building practices →"}
                </button>
              )}
            </div>
          </div>
        </div>
        {footer}
      </div>
    </div>
  );
}
