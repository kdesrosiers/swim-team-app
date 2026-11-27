// src/components/SeasonScheduleGrid.jsx
// Roster group × weekday grid of practice start times plus pool per group.
// Used by Seasons Management and the team setup wizard.
import React from "react";
import "../pages/ConfigMaintenance.css";

export const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const POOL_OPTIONS = ["SCY", "SCM", "LCM"];

/**
 * @param {string[]} rosters       roster group names, in display order
 * @param {object}   schedule      { [roster]: { pool?, Mon..Sun: "HH:MM" | "OFF" } }
 * @param {function} onChange      receives the next schedule object
 */
export default function SeasonScheduleGrid({ rosters, schedule = {}, onChange }) {
  function setCell(roster, field, value) {
    onChange({
      ...schedule,
      [roster]: { ...schedule[roster], [field]: value },
    });
  }

  return (
    <div className="season-schedule-table">
      <div className="season-schedule-row season-schedule-row--header">
        <div className="season-schedule-cell season-schedule-cell--roster">Group</div>
        <div className="season-schedule-cell season-schedule-cell--pool">Pool</div>
        {DOW.map(day => (
          <div key={day} className="season-schedule-cell season-schedule-cell--day">{day}</div>
        ))}
      </div>
      {rosters.map(roster => {
        const rSched = schedule[roster] || {};
        return (
          <div key={roster} className="season-schedule-row">
            <div className="season-schedule-cell season-schedule-cell--roster">
              <span className="roster-label">{roster}</span>
            </div>
            <div className="season-schedule-cell season-schedule-cell--pool">
              <select
                className="pool-select-sm"
                value={rSched.pool || ""}
                onChange={(e) => setCell(roster, "pool", e.target.value)}
                title="Blank uses the team's default pool"
              >
                <option value="">--</option>
                {POOL_OPTIONS.map(p => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </select>
            </div>
            {DOW.map(day => (
              <div key={day} className="season-schedule-cell season-schedule-cell--day">
                <input
                  type="text"
                  className="time-input-sm"
                  placeholder="OFF"
                  value={rSched[day] && rSched[day] !== "OFF" ? rSched[day] : ""}
                  onChange={(e) => setCell(roster, day, e.target.value)}
                  title="24h start time, e.g. 17:30 — leave blank for no practice"
                />
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}
