// src/pages/ConfigMaintenance.js
// Team roster groups, default warmups, default roster and off-season pool.
// Weekly practice schedules live on each season (Seasons Management).
import React, { useState, useEffect } from "react";
import { useNavigate, Link } from "react-router-dom";
import toast from "react-hot-toast";
import "./ConfigMaintenance.css";
import { listRosterGroups } from "../api/swimmers";
import { getTeam, updateTeam } from "../api/team";
import RosterGroupEditor from "../components/RosterGroupEditor";

function ConfigMaintenance() {
  const navigate = useNavigate();
  const [groups, setGroups] = useState([]);
  const [team, setTeam] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    loadConfiguration();
  }, []);

  async function loadConfiguration() {
    try {
      setLoading(true);
      setLoadError(false);
      const [g, t] = await Promise.all([listRosterGroups(), getTeam()]);
      setGroups(g);
      setTeam(t);
    } catch (e) {
      console.error("Failed to load config", e);
      toast.error("Failed to load configuration");
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }

  async function saveSettings(settings) {
    try {
      setTeam(await updateTeam({ settings }));
      toast.success("Saved");
    } catch (e) {
      toast.error(e.message || "Failed to save");
    }
  }

  if (loading) {
    return (
      <div className="config-page">
        <div className="config-container">
          <h1>Roster Configuration</h1>
          <p>Loading configuration...</p>
        </div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="config-page">
        <div className="config-container">
          <h1>Roster Configuration</h1>
          <p>Failed to load configuration.</p>
          <button onClick={loadConfiguration}>Retry</button>
        </div>
      </div>
    );
  }

  return (
    <div className="config-page">
      <div className="config-container">
        <div className="config-header">
          <div className="config-header-left">
            <button className="back-btn" onClick={() => navigate("/home/config")}>
              ← Back
            </button>
            <h1>Roster Configuration</h1>
          </div>
          <div className="config-actions">
            <button className="config-btn" onClick={loadConfiguration}>
              🔄 Reload
            </button>
          </div>
        </div>

        {/* Default Roster */}
        <section className="config-section">
          <h2>Team Default Roster</h2>
          <p style={{ fontSize: "0.85rem", color: "#6b7280", marginBottom: "8px" }}>
            Preselected for coaches who haven't chosen their own default in Settings.
          </p>
          <select
            className="default-roster-select"
            value={team?.settings?.defaultRosterGroup || ""}
            onChange={(e) => saveSettings({ defaultRosterGroup: e.target.value || null })}
          >
            <option value="">-- Select Default --</option>
            {groups.map(g => (
              <option key={g._id} value={g._id}>{g.name}</option>
            ))}
          </select>
        </section>

        {/* Off-Season Default Pool */}
        <section className="config-section">
          <h2>Off-Season Default Pool Type</h2>
          <p style={{ fontSize: "0.85rem", color: "#6b7280", marginBottom: "8px" }}>
            Used when the practice date falls outside any configured season.
          </p>
          <select
            className="default-roster-select"
            value={team?.settings?.defaultPool || "SCM"}
            onChange={(e) => saveSettings({ defaultPool: e.target.value })}
          >
            <option value="SCY">SCY — Short Course Yards</option>
            <option value="SCM">SCM — Short Course Meters</option>
            <option value="LCM">LCM — Long Course Meters</option>
          </select>
        </section>

        {/* Roster Groups */}
        <section className="config-section">
          <div className="section-header">
            <h2>Roster Groups</h2>
          </div>
          <p style={{ fontSize: "0.85rem", color: "#6b7280", marginBottom: "12px" }}>
            Changes save automatically. Renaming a group also updates its name on saved practices.
            Practice times are set per season in{" "}
            <Link to="/home/config/seasons">Seasons Management</Link>.
          </p>
          <RosterGroupEditor
            groups={groups}
            onGroupsChange={setGroups}
            defaultGroupId={team?.settings?.defaultRosterGroup}
            onDefaultChange={(id) => saveSettings({ defaultRosterGroup: id })}
            showWarmups
          />
        </section>
      </div>
    </div>
  );
}

export default ConfigMaintenance;
