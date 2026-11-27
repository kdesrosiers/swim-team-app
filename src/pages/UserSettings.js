import React, { useState } from "react";
import { Link } from "react-router-dom";
import toast from "react-hot-toast";
import { updateMe, ROLE_LABELS } from "../api/team";
import { useAuth } from "../context/AuthContext";
import "./UserSettings.css";

export default function UserSettings() {
  const { user, setSession } = useAuth();
  const [formData, setFormData] = useState({
    exportDirectory: user?.exportDirectory || "",
  });
  const [saving, setSaving] = useState(false);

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
