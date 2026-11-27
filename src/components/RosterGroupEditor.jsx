// src/components/RosterGroupEditor.jsx
// Add / rename / recolor / reorder / delete a team's roster groups, with an
// optional default-warmup field per group. Every change saves immediately
// through /api/roster-groups. Used by Roster Configuration and the setup wizard.
import React, { useState } from "react";
import toast from "react-hot-toast";
import { createRosterGroup, updateRosterGroup, deleteRosterGroup } from "../api/swimmers";
import "../pages/ConfigMaintenance.css";

const PALETTE = ["#3b82f6", "#10b981", "#f59e0b", "#ef4444", "#8b5cf6", "#06b6d4", "#ec4899", "#64748b"];

/**
 * @param {object[]} groups          roster groups (sorted by displayOrder)
 * @param {function} onGroupsChange  receives the next groups array
 * @param {string}   defaultGroupId  current team default group id (optional)
 * @param {function} onDefaultChange called with a group id when "Make default" is clicked (optional)
 * @param {boolean}  showWarmups     show a default-warmup textarea per group
 * @param {string[]} suggestions     quick-add names shown as chips when not already used
 */
export default function RosterGroupEditor({
  groups,
  onGroupsChange,
  defaultGroupId,
  onDefaultChange,
  showWarmups = false,
  suggestions = [],
}) {
  const [newName, setNewName] = useState("");
  const [drafts, setDrafts] = useState({}); // id → { name?, warmup? } being edited
  const [busy, setBusy] = useState(false);

  const replace = (updated) => onGroupsChange(groups.map((g) => (g._id === updated._id ? updated : g)));

  async function addGroup(name) {
    const trimmed = (name ?? newName).trim();
    if (!trimmed) return;
    if (groups.some((g) => g.name.toLowerCase() === trimmed.toLowerCase())) {
      toast.error(`"${trimmed}" already exists`);
      return;
    }
    setBusy(true);
    try {
      const created = await createRosterGroup({
        name: trimmed,
        displayOrder: groups.length ? Math.max(...groups.map((g) => g.displayOrder || 0)) + 1 : 0,
        color: PALETTE[groups.length % PALETTE.length],
      });
      onGroupsChange([...groups, created]);
      if (name === undefined) setNewName("");
    } catch (e) {
      toast.error(e.message || "Failed to add group");
    } finally {
      setBusy(false);
    }
  }

  async function save(group, updates) {
    try {
      replace(await updateRosterGroup(group._id, updates));
      return true;
    } catch (e) {
      toast.error(e.message || "Failed to save group");
      return false;
    }
  }

  function setDraft(id, field, value) {
    setDrafts((prev) => ({ ...prev, [id]: { ...prev[id], [field]: value } }));
  }

  function clearDraft(id, field) {
    setDrafts((prev) => {
      const next = { ...prev, [id]: { ...prev[id] } };
      delete next[id][field];
      return next;
    });
  }

  async function commitName(group) {
    const draft = drafts[group._id]?.name;
    if (draft === undefined) return;
    const trimmed = draft.trim();
    if (trimmed && trimmed !== group.name) {
      if (await save(group, { name: trimmed })) toast.success(`Renamed to "${trimmed}"`);
    }
    clearDraft(group._id, "name");
  }

  async function commitWarmup(group) {
    const draft = drafts[group._id]?.warmup;
    if (draft === undefined) return;
    if (draft !== (group.warmup || "")) await save(group, { warmup: draft });
    clearDraft(group._id, "warmup");
  }

  async function move(index, delta) {
    const target = index + delta;
    if (target < 0 || target >= groups.length) return;
    // Rewrite every order so legacy duplicate/missing displayOrder values are normalized
    const reordered = [...groups];
    [reordered[index], reordered[target]] = [reordered[target], reordered[index]];
    const withOrder = reordered.map((g, i) => ({ ...g, displayOrder: i }));
    onGroupsChange(withOrder);
    try {
      await Promise.all(
        withOrder
          .filter((g, i) => groups.find((o) => o._id === g._id)?.displayOrder !== i)
          .map((g) => updateRosterGroup(g._id, { displayOrder: g.displayOrder }))
      );
    } catch (e) {
      toast.error(e.message || "Failed to reorder");
      onGroupsChange(groups);
    }
  }

  async function remove(group) {
    if (!window.confirm(`Delete roster group "${group.name}"? Existing practices keep their label.`)) return;
    try {
      await deleteRosterGroup(group._id);
      onGroupsChange(groups.filter((g) => g._id !== group._id));
      toast.success(`Deleted "${group.name}"`);
    } catch (e) {
      toast.error(e.message || "Failed to delete group");
    }
  }

  const unusedSuggestions = suggestions.filter(
    (s) => !groups.some((g) => g.name.toLowerCase() === s.toLowerCase())
  );

  return (
    <div className="roster-group-editor">
      <div className="add-roster-row">
        <input
          type="text"
          className="add-roster-input"
          placeholder="New group name..."
          value={newName}
          maxLength={100}
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && addGroup()}
        />
        <button className="config-btn add" onClick={() => addGroup()} disabled={busy || !newName.trim()}>
          ➕ Add
        </button>
      </div>

      {unusedSuggestions.length > 0 && (
        <div className="roster-suggestions">
          <span className="roster-suggestions-label">Quick add:</span>
          {unusedSuggestions.map((s) => (
            <button key={s} className="suggestion-chip" onClick={() => addGroup(s)} disabled={busy}>
              + {s}
            </button>
          ))}
        </div>
      )}

      {groups.length === 0 && (
        <p className="empty-message">No roster groups yet. Add one above.</p>
      )}

      {groups.map((group, i) => {
        const isDefault = defaultGroupId && String(defaultGroupId) === String(group._id);
        return (
          <div key={group._id} className={`roster-card${showWarmups ? "" : " roster-card--compact"}`}>
            <div className="roster-header">
              <input
                type="color"
                className="roster-color-input"
                value={group.color || "#64748b"}
                onChange={(e) => replace({ ...group, color: e.target.value })}
                onBlur={(e) => save(group, { color: e.target.value })}
                title="Group color"
              />
              <input
                type="text"
                className="roster-name-input"
                value={drafts[group._id]?.name ?? group.name}
                maxLength={100}
                onChange={(e) => setDraft(group._id, "name", e.target.value)}
                onBlur={() => commitName(group)}
                onKeyDown={(e) => e.key === "Enter" && e.target.blur()}
                title="Click to rename this group"
              />
              {onDefaultChange && (
                isDefault ? (
                  <span className="default-badge">Team default</span>
                ) : (
                  <button className="roster-mini-btn" onClick={() => onDefaultChange(group._id)}>
                    Make team default
                  </button>
                )
              )}
              <button className="roster-mini-btn" onClick={() => move(i, -1)} disabled={i === 0} title="Move up">↑</button>
              <button className="roster-mini-btn" onClick={() => move(i, 1)} disabled={i === groups.length - 1} title="Move down">↓</button>
              <button className="delete-roster-btn" onClick={() => remove(group)} title="Delete group">❌</button>
            </div>

            {showWarmups && (
              <div className="roster-field">
                <label>Default warmup:</label>
                <textarea
                  className="warmup-textarea"
                  placeholder={"e.g. 400 swim\n4 x 100 K/S/D/S @ 2:00\n4 x 50 build @ :50"}
                  value={drafts[group._id]?.warmup ?? group.warmup ?? ""}
                  onChange={(e) => setDraft(group._id, "warmup", e.target.value)}
                  onBlur={() => commitWarmup(group)}
                  rows={4}
                />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
