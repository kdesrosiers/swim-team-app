import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import toast from "react-hot-toast";
import { updateMe, getTeam, ROLE_LABELS } from "../api/team";
import { listRosterGroups } from "../api/swimmers";
import { useAuth } from "../context/AuthContext";
import "./UserSettings.css";

export default function UserSettings() {
  const { user, setSession } = useAuth();
  const [formData, setFormData] = useState({
    exportDirectory: user?.exportDirectory || "",
    defaultRosterGroup: user?.defaultRosterGroup || "",
  });
  const [saving, setSaving] = useState(false);
  const [groups, setGroups] = useState([]);
  const [teamDefaultName, setTeamDefaultName] = useState("");

  // Roster groups for the personal default picker
  useEffect(() => {
    if (!user?.team) return;
    Promise.all([listRosterGroups(), getTeam()])
      .then(([g, t]) => {
        const active = g.filter((x) => x.isActive !== false);
        setGroups(active);
        const teamDefault = active.find((x) => x._id === t.settings?.defaultRosterGroup);
        setTeamDefaultName(teamDefault?.name || "");
      })
      .catch(() => toast.error("Failed to load roster groups"));
  }, [user?.team]);

  const handleChange = (e) => {
    setFormData({
      ...formData,
      [e.target.name]: e.target.value,
    });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    if (!user) {
      toast.error("User not found");
      return;
    }

    setSaving(true);

    try {
      const updatedUser = await updateMe({
        exportDirectory: formData.exportDirectory,
        ...(user.team ? { defaultRosterGroup: formData.defaultRosterGroup || null } : {}),
      });
      setSession({ user: updatedUser });

      toast.success("Settings saved successfully!");
    } catch (error) {
      console.error("Error saving settings:", error);
      toast.error(error.message || "Failed to save settings");
    } finally {
      setSaving(false);
    }
  };

  if (!user) {
    return <div className="user-settings"><p>Loading...</p></div>;
  }

  return (
    <div className="user-settings">
      <div className="settings-container">
        <div className="settings-card">
          <h1>User Settings</h1>

          <div className="settings-section">
            <h2>Profile Information</h2>
            <div className="info-grid">
              <div className="info-item">
                <label>Name</label>
                <p>{user.firstName} {user.lastName}</p>
              </div>
              <div className="info-item">
                <label>Email</label>
                <p>{user.email}</p>
              </div>
              <div className="info-item">
                <label>Username</label>
                <p>{user.username}</p>
              </div>
              {user.team && (
                <div className="info-item">
                  <label>Team</label>
                  <p>{user.team.name}</p>
                </div>
              )}
              {user.role && (
                <div className="info-item">
                  <label>Role</label>
                  <p>{ROLE_LABELS[user.role] || user.role}</p>
                </div>
              )}
            </div>
            <p className="settings-link">
              <Link to="/change-password">Change password</Link>
            </p>
          </div>

          <form onSubmit={handleSubmit} className="settings-form">
            {user.team && (
              <div className="settings-section">
                <h2>Practice Defaults</h2>
                <div className="form-group">
                  <label htmlFor="defaultRosterGroup">My Default Roster Group</label>
                  <select
                    id="defaultRosterGroup"
                    name="defaultRosterGroup"
                    value={formData.defaultRosterGroup}
                    onChange={handleChange}
                  >
                    <option value="">
                      {teamDefaultName ? `Use team default (${teamDefaultName})` : "Use team default"}
                    </option>
                    {groups.map((g) => (
                      <option key={g._id} value={g._id}>{g.name}</option>
                    ))}
                  </select>
                  <small>
                    Preselected for you in the Practice Builder and Practice Library.
                    Other coaches keep their own default.
                  </small>
                </div>
              </div>
            )}

            <div className="settings-section">
              <h2>Export Settings</h2>
              <div className="form-group">
                <label htmlFor="exportDirectory">Export Directory</label>
                <input
                  type="text"
                  id="exportDirectory"
                  name="exportDirectory"
                  value={formData.exportDirectory}
                  onChange={handleChange}
                  placeholder="e.g., C:\\Users\\YourName\\Desktop\\Practices"
                />
                <small>
                  Where practice files will be saved when you export. Leave empty to use default.
                </small>
              </div>
            </div>

            <button type="submit" className="save-btn" disabled={saving}>
              {saving ? "Saving..." : "Save Settings"}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
