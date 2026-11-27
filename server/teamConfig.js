// server/teamConfig.js
// Team-scoped configuration: translates between the Team / RosterGroup / Season
// collections and the JSON shapes the frontend already consumes
// (formerly served from server/config/*.json, which was shared by every user).

import mongoose from "mongoose";
import { Team, RosterGroup, Season, Practice } from "./models.js";
import { validateSeasonsConfig } from "./seasonsConfig.js";
import { getAcronymsConfig } from "./acronymsConfig.js";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function todayYMD() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Create a team seeded with the default acronym dictionary. */
export async function createTeam({ name, abbreviation, onboardingCompleted = false }) {
  const defaults = getAcronymsConfig() || { strokes: {}, styles: {} };
  return Team.create({
    name,
    abbreviation: abbreviation || undefined,
    acronyms: { strokes: defaults.strokes || {}, styles: defaults.styles || {} },
    onboarding: { completed: onboardingCompleted, step: onboardingCompleted ? "done" : "basics" },
  });
}

/** Roster groups for a team, in display order. */
export function listGroups(teamId) {
  return RosterGroup.find({ teamId }).sort({ displayOrder: 1, name: 1 });
}

/** Season schedule entries keyed by roster group name (the shape the UI uses). */
function scheduleByName(season, groupNameById) {
  const out = {};
  for (const entry of season.schedule || []) {
    const name = groupNameById.get(String(entry.rosterGroup));
    if (!name) continue; // group was deleted
    const row = entry.pool ? { pool: entry.pool } : {};
    for (const d of DAYS) row[d] = entry[d] || "OFF";
    out[name] = row;
  }
  return out;
}

/**
 * GET /api/config shape:
 * { rosters, defaultRoster, defaultPool, warmups, practiceSchedule }
 * practiceSchedule is the schedule of the season covering today (if any),
 * which preserves the library's "guess practice time" behavior.
 * defaultRoster resolves per caller: their own default group if it is still
 * an active group on the team, else the team default.
 */
export async function buildConfig(teamId, userDefaultGroupId = null) {
  const [team, groups, current] = await Promise.all([
    Team.findById(teamId),
    listGroups(teamId).where({ isActive: { $ne: false } }),
    Season.findOne({ teamId, startDate: { $lte: todayYMD() }, endDate: { $gte: todayYMD() } }),
  ]);

  const groupNameById = new Map(groups.map((g) => [String(g._id), g.name]));
  const teamDefaultId = team?.settings?.defaultRosterGroup;
  const nameOf = (id) => (id ? groupNameById.get(String(id)) || "" : "");
  const warmups = {};
  for (const g of groups) warmups[g.name] = g.warmup || "";

  return {
    rosters: groups.map((g) => g.name),
    defaultRoster: nameOf(userDefaultGroupId) || nameOf(teamDefaultId),
    defaultPool: team?.settings?.defaultPool || "SCM",
    warmups,
    practiceSchedule: current ? scheduleByName(current, groupNameById) : {},
  };
}

/** GET /api/seasons shape: { seasons: [{ id, title, startDate, endDate, schedule }] } */
export async function buildSeasons(teamId) {
  const [seasons, groups] = await Promise.all([
    Season.find({ teamId }).sort({ startDate: 1 }),
    listGroups(teamId),
  ]);
  const groupNameById = new Map(groups.map((g) => [String(g._id), g.name]));
  return {
    seasons: seasons.map((s) => ({
      id: String(s._id),
      title: s.title,
      startDate: s.startDate,
      endDate: s.endDate,
      schedule: scheduleByName(s, groupNameById),
    })),
  };
}

/**
 * PUT /api/seasons — replace the team's seasons with the given list.
 * Seasons whose id is an existing team season are updated, others created,
 * and team seasons missing from the list are deleted.
 */
export async function saveSeasons(teamId, body) {
  const seasons = body && Array.isArray(body.seasons) ? body.seasons : [];
  // Blank cells in the UI mean OFF / "use team default pool"
  const cfg = {
    seasons: seasons.map((s) => ({
      ...s,
      schedule: Object.fromEntries(
        Object.entries(s.schedule || {}).map(([name, row]) => {
          const clean = { ...row };
          if (!clean.pool) delete clean.pool;
          for (const d of DAYS) {
            const v = typeof clean[d] === "string" ? clean[d].trim() : clean[d];
            clean[d] = !v || v.toUpperCase() === "OFF" ? "OFF" : v;
          }
          return [name, clean];
        })
      ),
    })),
  };
  validateSeasonsConfig(cfg);

  const groups = await listGroups(teamId);
  const groupIdByName = new Map(groups.map((g) => [g.name, g._id]));

  const toDoc = (s) => ({
    title: s.title.trim(),
    startDate: s.startDate,
    endDate: s.endDate,
    schedule: Object.entries(s.schedule || {})
      .filter(([name]) => groupIdByName.has(name))
      .map(([name, row]) => {
        const entry = { rosterGroup: groupIdByName.get(name), pool: row.pool || null };
        for (const d of DAYS) entry[d] = row[d] || "OFF";
        return entry;
      }),
  });

  const existing = await Season.find({ teamId }).select("_id");
  const existingIds = new Set(existing.map((s) => String(s._id)));
  const keepIds = [];

  for (const s of cfg.seasons) {
    const doc = toDoc(s);
    if (s.id && existingIds.has(String(s.id))) {
      const season = await Season.findOne({ _id: s.id, teamId });
      season.set(doc);
      await season.save();
      keepIds.push(season._id);
    } else {
      const created = await Season.create({ ...doc, teamId });
      keepIds.push(created._id);
    }
  }

  await Season.deleteMany({ teamId, _id: { $nin: keepIds } });
  return buildSeasons(teamId);
}

/** Team acronyms as a plain { strokes, styles } object. */
export async function getTeamAcronyms(teamId) {
  const team = await Team.findById(teamId);
  const a = team?.toObject({ flattenMaps: true }).acronyms || {};
  return { strokes: a.strokes || {}, styles: a.styles || {} };
}

/**
 * Practice.roster is a display string that may hold several rosters joined
 * with "/" (e.g. "Senior 1/Senior 2"). Rewrite occurrences of oldName.
 */
export async function renameRosterInPractices(teamId, oldName, newName) {
  const escaped = oldName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const practices = await Practice.find({
    teamId,
    roster: { $regex: `(^|\\/)${escaped}(\\/|$)` },
  }).select("roster");

  const ops = practices.map((p) => ({
    updateOne: {
      filter: { _id: p._id },
      update: {
        $set: {
          roster: p.roster
            .split("/")
            .map((part) => (part === oldName ? newName : part))
            .join("/"),
        },
      },
    },
  }));
  if (ops.length) await Practice.bulkWrite(ops);
  return ops.length;
}

/** Remove a deleted group's rows from every season schedule on the team. */
export async function removeGroupFromSeasons(teamId, groupId) {
  await Season.updateMany(
    { teamId },
    { $pull: { schedule: { rosterGroup: new mongoose.Types.ObjectId(String(groupId)) } } }
  );
}

/** Public summary of a team for auth responses. */
export function teamSummary(team) {
  if (!team) return null;
  return {
    _id: team._id,
    name: team.name,
    abbreviation: team.abbreviation,
    onboardingCompleted: !!team.onboarding?.completed,
    onboardingStep: team.onboarding?.step || "basics",
  };
}
