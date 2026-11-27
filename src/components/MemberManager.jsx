// src/components/MemberManager.jsx
// Head coach tool: create coach accounts on the team, change roles, reset
// passwords and remove members. New accounts get a temporary password that is
// shown once here; the coach must change it on first sign-in.
import React, { useEffect, useState } from "react";
import toast from "react-hot-toast";
import {
  listMembers, addMember, updateMemberRole, resetMemberPassword, removeMember, ROLE_LABELS,
} from "../api/team";
import "../pages/ConfigMaintenance.css";
import "../pages/TeamSettings.css";

const ROLE_HELP = {
  head_coach: "Everything, including team setup and coach accounts",
  assistant: "Build and edit any team practice, manage swimmers",
  viewer: "Read-only access to the practice library",
};

const EMPTY_FORM = { firstName: "", lastName: "", email: "", role: "assistant" };

export default function MemberManager({ currentUserId }) {
  const [members, setMembers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [credential, setCredential] = useState(null); // { name, email, tempPassword }

  useEffect(() => {
    listMembers()
      .then(setMembers)
      .catch((e) => toast.error(e.message || "Failed to load coaches"))
      .finally(() => setLoading(false));
  }, []);

  const handleChange = (e) => setForm({ ...form, [e.target.name]: e.target.value });

  async function handleAdd(e) {
    e.preventDefault();
    setSaving(true);
    try {
      const { member, tempPassword } = await addMember(form);
      setMembers((prev) => [...prev, member]);
      setCredential({ name: `${member.firstName} ${member.lastName}`, email: member.email, tempPassword });
      setForm(EMPTY_FORM);
    } catch (err) {
      toast.error(err.message || "Failed to add coach");
    } finally {
      setSaving(false);
    }
  }

  async function changeRole(member, role) {
    try {
      const updated = await updateMemberRole(member._id, role);
      setMembers((prev) => prev.map((m) => (m._id === updated._id ? updated : m)));
      toast.success(`${member.firstName} is now ${ROLE_LABELS[role]}`);
    } catch (err) {
      toast.error(err.message || "Failed to change role");
    }
  }

  async function resetPassword(member) {
    if (!window.confirm(`Reset ${member.firstName}'s password? Their current password will stop working.`)) return;
    try {
      const { tempPassword } = await resetMemberPassword(member._id);
      setCredential({ name: `${member.firstName} ${member.lastName}`, email: member.email, tempPassword });
    } catch (err) {
      toast.error(err.message || "Failed to reset password");
    }
  }

  async function remove(member) {
    if (!window.confirm(`Remove ${member.firstName} ${member.lastName} from the team? Their account will be deactivated.`)) return;
    try {
      await removeMember(member._id);
      setMembers((prev) => prev.filter((m) => m._id !== member._id));
      toast.success("Coach removed");
    } catch (err) {
      toast.error(err.message || "Failed to remove coach");
    }
  }

  function copyCredential() {
    const text = `Sign in at ${window.location.origin}/login\nEmail: ${credential.email}\nTemporary password: ${credential.tempPassword}`;
    navigator.clipboard?.writeText(text).then(
      () => toast.success("Copied sign-in details"),
      () => toast.error("Copy failed — select the text manually")
    );
  }

  return (
    <div className="member-manager">
      {credential && (
        <div className="credential-box" role="status">
          <div className="credential-box-header">
            <strong>Share these sign-in details with {credential.name}</strong>
            <button className="credential-close" onClick={() => setCredential(null)} title="Dismiss">✕</button>
          </div>
          <p className="credential-warning">This temporary password is shown only once. They'll set their own password when they first sign in.</p>
          <dl className="credential-details">
            <dt>Email</dt><dd>{credential.email}</dd>
            <dt>Temporary password</dt><dd><code>{credential.tempPassword}</code></dd>
          </dl>
          <button className="config-btn" onClick={copyCredential}>📋 Copy sign-in details</button>
        </div>
      )}

      <form className="member-add-form" onSubmit={handleAdd}>
        <h3>Add a coach</h3>
        <div className="member-add-grid">
          <input name="firstName" className="form-input" placeholder="First name" value={form.firstName} onChange={handleChange} required />
          <input name="lastName" className="form-input" placeholder="Last name" value={form.lastName} onChange={handleChange} required />
          <input name="email" type="email" className="form-input" placeholder="Email" value={form.email} onChange={handleChange} required />
          <select name="role" className="form-input" value={form.role} onChange={handleChange}>
            {Object.entries(ROLE_LABELS).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
          <button type="submit" className="config-btn add" disabled={saving}>
            {saving ? "Creating..." : "➕ Create account"}
          </button>
        </div>
        <p className="member-role-help">{ROLE_LABELS[form.role]}: {ROLE_HELP[form.role]}</p>
      </form>

      {loading ? (
        <p>Loading coaches...</p>
      ) : (
        <div className="member-table-wrap">
          <table className="member-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Role</th>
                <th>Last sign-in</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {members.map((m) => {
                const isSelf = String(m._id) === String(currentUserId);
                return (
                  <tr key={m._id}>
                    <td>
                      {m.firstName} {m.lastName}
                      {isSelf && <span className="member-you"> (you)</span>}
                    </td>
                    <td>{m.email}</td>
                    <td>
                      <select
                        className="pool-select-sm"
                        value={m.role}
                        onChange={(e) => changeRole(m, e.target.value)}
                        disabled={isSelf}
                        title={isSelf ? "Ask another head coach to change your role" : undefined}
                      >
                        {Object.entries(ROLE_LABELS).map(([value, label]) => (
                          <option key={value} value={value}>{label}</option>
                        ))}
                      </select>
                    </td>
                    <td>
                      {m.mustChangePassword
                        ? <span className="member-pending">Hasn't signed in yet</span>
                        : m.lastLogin ? new Date(m.lastLogin).toLocaleDateString() : "—"}
                    </td>
                    <td>
                      {!isSelf && (
                        <div className="member-actions">
                          <button className="roster-mini-btn" onClick={() => resetPassword(m)}>Reset password</button>
                          <button className="delete-roster-btn" onClick={() => remove(m)} title="Remove from team">❌</button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
