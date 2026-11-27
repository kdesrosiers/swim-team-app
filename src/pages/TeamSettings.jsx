// src/pages/TeamSettings.jsx
// Head coach: team name/abbreviation, coach accounts and roles.
import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import toast from "react-hot-toast";
import { getTeam, updateTeam } from "../api/team";
import { useAuth } from "../context/AuthContext";
import MemberManager from "../components/MemberManager";
import "./ConfigMaintenance.css";
import "./TeamSettings.css";

export default function TeamSettings() {
  const navigate = useNavigate();
  const { user, refresh } = useAuth();
  const [info, setInfo] = useState({ name: "", abbreviation: "" });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    getTeam()
      .then((t) => setInfo({ name: t.name || "", abbreviation: t.abbreviation || "" }))
      .catch((e) => toast.error(e.message || "Failed to load team"))
      .finally(() => setLoading(false));
  }, []);

  async function saveInfo(e) {
    e.preventDefault();
    if (!info.name.trim()) {
      toast.error("Team name is required");
      return;
    }
    setSaving(true);
    try {
      await updateTeam({ name: info.name.trim(), abbreviation: info.abbreviation.trim() });
      await refresh();
      toast.success("Team details saved");
    } catch (err) {
      toast.error(err.message || "Failed to save team");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="config-page">
      <div className="config-container">
        <div className="config-header">
          <div className="config-header-left">
            <button className="back-btn" onClick={() => navigate("/home/config")}>← Back</button>
            <h1>Team & Coaches</h1>
          </div>
          <div className="config-actions">
            <button className="config-btn" onClick={() => navigate("/setup?step=basics")}>
              🧭 Re-run setup wizard
            </button>
          </div>
        </div>

        <section className="config-section">
          <h2>Team details</h2>
          {loading ? (
            <p>Loading...</p>
          ) : (
            <form className="team-info-grid" onSubmit={saveInfo}>
              <div className="form-group">
                <label>Team name</label>
                <input className="form-input" value={info.name} maxLength={200}
                  onChange={(e) => setInfo({ ...info, name: e.target.value })} />
              </div>
              <div className="form-group">
                <label>Abbreviation</label>
                <input className="form-input" value={info.abbreviation} maxLength={10}
                  onChange={(e) => setInfo({ ...info, abbreviation: e.target.value })} />
              </div>
              <button type="submit" className="config-btn save" disabled={saving}>
                {saving ? "Saving..." : "💾 Save"}
              </button>
            </form>
          )}
        </section>

        <section className="config-section">
          <h2>Coaches</h2>
          <p style={{ fontSize: "0.85rem", color: "#6b7280", marginBottom: "12px" }}>
            Coaches join {user?.team?.name || "the team"} when you create their account here.
            Every coach sees the whole team's practice library; viewers can't edit or see swimmer records.
          </p>
          <MemberManager currentUserId={user?._id} />
        </section>
      </div>
    </div>
  );
}
