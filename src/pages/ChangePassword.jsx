// src/pages/ChangePassword.jsx
// Forced after signing in with a temporary password (account created by a head
// coach); also reachable from User Settings.
import React, { useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import toast from "react-hot-toast";
import { changePassword } from "../api/team";
import { useAuth, gateFor } from "../context/AuthContext";
import "./Login.css";

export default function ChangePassword() {
  const navigate = useNavigate();
  const { user, setSession, logout } = useAuth();
  const [form, setForm] = useState({ currentPassword: "", newPassword: "", confirmPassword: "" });
  const [saving, setSaving] = useState(false);

  if (!user) return <Navigate to="/login" replace />;
  const forced = !!user.mustChangePassword;

  const handleChange = (e) => setForm({ ...form, [e.target.name]: e.target.value });

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (form.newPassword !== form.confirmPassword) {
      toast.error("New passwords do not match");
      return;
    }
    if (form.newPassword.length < 8) {
      toast.error("Password must be at least 8 characters");
      return;
    }
    if (form.newPassword === form.currentPassword) {
      toast.error("Choose a password different from the current one");
      return;
    }

    setSaving(true);
    try {
      const data = await changePassword(form.currentPassword, form.newPassword);
      setSession(data);
      toast.success("Password updated");
      navigate(gateFor(data.user) || (forced ? "/home" : "/home/settings"));
    } catch (error) {
      toast.error(error.message || "Failed to change password");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="login-page">
      <div className="login-container">
        <div className="login-card">
          <div className="login-header">
            <h1>{forced ? "Set Your Password" : "Change Password"}</h1>
            <p>
              {forced
                ? `Welcome to ${user.team?.name || "the team"}! Replace the temporary password your head coach gave you.`
                : "Enter your current password and choose a new one."}
            </p>
          </div>

          <form onSubmit={handleSubmit} className="login-form">
            <div className="form-group">
              <label htmlFor="currentPassword">{forced ? "Temporary Password" : "Current Password"}</label>
              <input
                type="password"
                id="currentPassword"
                name="currentPassword"
                value={form.currentPassword}
                onChange={handleChange}
                required
                autoComplete="current-password"
              />
            </div>
            <div className="form-group">
              <label htmlFor="newPassword">New Password</label>
              <input
                type="password"
                id="newPassword"
                name="newPassword"
                value={form.newPassword}
                onChange={handleChange}
                required
                minLength="8"
                placeholder="Min. 8 characters"
                autoComplete="new-password"
              />
            </div>
            <div className="form-group">
              <label htmlFor="confirmPassword">Confirm New Password</label>
              <input
                type="password"
                id="confirmPassword"
                name="confirmPassword"
                value={form.confirmPassword}
                onChange={handleChange}
                required
                autoComplete="new-password"
              />
            </div>

            <button type="submit" className="login-btn" disabled={saving}>
              {saving ? "Saving..." : "Save Password"}
            </button>
          </form>

          <div className="login-footer">
            <p>
              {forced ? (
                <Link to="/login" onClick={logout}>Sign out</Link>
              ) : (
                <Link to="/home/settings">Cancel</Link>
              )}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
