// server/scripts/migrateToTeams.js
//
// One-time migration from the single-team setup (global JSON config files +
// per-user data) to team-scoped data.
//
// Usage:
//   node server/scripts/migrateToTeams.js --owner you@example.com --team "Ocean Waves SC" [--abbr OWSC]
//        [--assistants a@x.com,b@y.com] [--dry-run]
//
// - Creates the team (or reuses the owner's team if already migrated) and makes the owner head coach.
// - Imports roster names, warmups, default roster/pool from server/config/roster.config.json.
// - Imports seasons + schedules from server/config/seasons.config.json.
// - Assigns every practice without a teamId to the team; isFavorite → favoritedBy[owner].
// - Moves the owner's (and listed assistants') roster groups, swimmers, locations and
//   time standards onto the team. Duplicate roster group names are merged.
// - Idempotent: re-running skips work already done. JSON files are left in place as a backup.
//
// Take a `mongodump` first.

import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import mongoose from "mongoose";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, "..", ".env") });

const { connectMongo } = await import("../db.js");
const { User, Team, RosterGroup, Season, Practice, Swimmer, Location, TimeStandardsSet } = await import("../models.js");
const { loadConfig } = await import("../config.js");
const { loadSeasonsConfig } = await import("../seasonsConfig.js");
const { loadAcronymsConfig } = await import("../acronymsConfig.js");

// ── Args ─────────────────────────────────────────────────────────────────────
function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
}
const DRY = process.argv.includes("--dry-run");
const ownerEmail = arg("owner")?.toLowerCase();
const teamNameArg = arg("team");
const abbrArg = arg("abbr");
const assistantEmails = (arg("assistants") || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);

if (!ownerEmail) {
  console.error('Usage: node server/scripts/migrateToTeams.js --owner <email> --team "<name>" [--abbr XYZ] [--assistants a@x,b@y] [--dry-run]');
  process.exit(1);
}

const log = (...a) => console.log(DRY ? "[dry-run]" : "[migrate]", ...a);
async function apply(desc, fn) {
  log(desc);
  if (!DRY) return fn();
}

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

// ── Main ─────────────────────────────────────────────────────────────────────
await connectMongo();
const users = User.collection; // raw access: legacy fields like swimTeam aren't in the schema

const owner = await users.findOne({ email: ownerEmail });
if (!owner) {
  console.error(`No user with email ${ownerEmail}`);
  process.exit(1);
}

// 1. Team
let team = owner.teamId ? await Team.findById(owner.teamId) : null;
if (team) {
  log(`Owner already on team "${team.name}" (${team._id}) — reusing it`);
} else {
  const name = teamNameArg || owner.swimTeam?.name;
  if (!name) {
    console.error("No --team given and the owner has no legacy swimTeam.name");
    process.exit(1);
  }
  const acr = await loadAcronymsConfig().catch(() => ({ strokes: {}, styles: {} }));
  const doc = {
    name,
    abbreviation: abbrArg || owner.swimTeam?.abbreviation || undefined,
    acronyms: { strokes: acr.strokes || {}, styles: acr.styles || {} },
    onboarding: { completed: true, step: "done" },
  };
  team = DRY ? new Team(doc) : await Team.create(doc);
  log(`Created team "${team.name}" (${team._id}) with acronyms from acronyms.config.json`);
}
const teamId = team._id;

// 2. Members
await apply(`Owner ${ownerEmail} → head_coach`, () =>
  users.updateOne({ _id: owner._id }, { $set: { teamId, role: "head_coach" }, $unset: { swimTeam: "" } })
);
const memberIds = [String(owner._id)];
for (const email of assistantEmails) {
  const u = await users.findOne({ email });
  if (!u) { log(`  ! assistant ${email} not found — skipped`); continue; }
  if (u.teamId && String(u.teamId) !== String(teamId)) { log(`  ! ${email} already on another team — skipped`); continue; }
  memberIds.push(String(u._id));
  await apply(`Assistant ${email} → assistant`, () =>
    users.updateOne({ _id: u._id }, { $set: { teamId, role: "assistant" }, $unset: { swimTeam: "" } })
  );
}

// 3. Roster groups: adopt members' groups, merging duplicate names
const teamGroups = new Map(); // name → _id
for (const g of await RosterGroup.collection.find({ teamId }).toArray()) teamGroups.set(g.name, g._id);

const legacyGroups = await RosterGroup.collection
  .find({ userId: { $in: memberIds }, teamId: { $exists: false } })
  .toArray();
for (const g of legacyGroups) {
  const existingId = teamGroups.get(g.name);
  if (existingId) {
    await apply(`Merge duplicate group "${g.name}" into ${existingId}`, async () => {
      await Swimmer.collection.updateMany({ group: g._id }, { $set: { group: existingId } });
      await RosterGroup.collection.deleteOne({ _id: g._id });
    });
  } else {
    teamGroups.set(g.name, g._id);
    await apply(`Adopt group "${g.name}"`, () =>
      RosterGroup.collection.updateOne({ _id: g._id }, { $set: { teamId } })
    );
  }
}

// Import roster names + warmups + order from roster.config.json
const rosterCfg = await loadConfig().catch((e) => { log(`roster.config.json not loaded: ${e.message}`); return null; });
if (rosterCfg) {
  for (const [i, name] of (rosterCfg.rosters || []).entries()) {
    const warmup = rosterCfg.warmups?.[name] || "";
    if (teamGroups.has(name)) {
      await apply(`Group "${name}": displayOrder=${i}${warmup ? ", warmup copied" : ""}`, () =>
        RosterGroup.collection.updateOne(
          { _id: teamGroups.get(name) },
          { $set: { displayOrder: i, ...(warmup ? { warmup } : {}) } }
        )
      );
    } else {
      const doc = { teamId, userId: String(owner._id), name, displayOrder: i, warmup, isActive: true, createdAt: new Date() };
      const id = DRY ? new mongoose.Types.ObjectId() : (await RosterGroup.collection.insertOne(doc)).insertedId;
      teamGroups.set(name, id);
      log(`Created group "${name}" from roster.config.json`);
    }
  }

  // Groups that existed only in the DB go after the configured ones
  const configured = new Set(rosterCfg.rosters || []);
  let next = configured.size;
  for (const [name, id] of teamGroups) {
    if (configured.has(name)) continue;
    const order = next++;
    await apply(`Group "${name}" (not in config): displayOrder=${order}`, () =>
      RosterGroup.collection.updateOne({ _id: id }, { $set: { displayOrder: order } })
    );
  }

  const settings = { "settings.defaultPool": rosterCfg.defaultPool || "SCM" };
  if (rosterCfg.defaultRoster && teamGroups.has(rosterCfg.defaultRoster)) {
    settings["settings.defaultRosterGroup"] = teamGroups.get(rosterCfg.defaultRoster);
  }
  await apply(`Team defaults: roster="${rosterCfg.defaultRoster || ""}", pool=${settings["settings.defaultPool"]}`, () =>
    Team.updateOne({ _id: teamId }, { $set: settings })
  );
}

// 4. Seasons from seasons.config.json
const seasonsCfg = await loadSeasonsConfig().catch((e) => { log(`seasons.config.json not loaded: ${e.message}`); return null; });
for (const s of seasonsCfg?.seasons || []) {
  const exists = await Season.exists({ teamId, title: s.title, startDate: s.startDate });
  if (exists) { log(`Season "${s.title}" already exists — skipped`); continue; }

  const schedule = [];
  for (const [name, row] of Object.entries(s.schedule || {})) {
    if (!teamGroups.has(name)) { log(`  ! season "${s.title}": unknown roster "${name}" — schedule row skipped`); continue; }
    const entry = { rosterGroup: teamGroups.get(name), pool: row.pool || null };
    for (const d of DAYS) entry[d] = row[d] || "OFF";
    schedule.push(entry);
  }
  await apply(`Create season "${s.title}" (${s.startDate} → ${s.endDate}, ${schedule.length} schedule rows)`, () =>
    Season.create({ teamId, title: s.title, startDate: s.startDate, endDate: s.endDate, schedule })
  );
}

// 5. Practices
const practices = Practice.collection;
const unscoped = await practices.countDocuments({ teamId: { $exists: false } });
const favs = await practices.countDocuments({ teamId: { $exists: false }, isFavorite: true });
await apply(`Practices: ${unscoped} assigned to team, ${favs} favorites → favoritedBy[owner]`, async () => {
  await practices.updateMany(
    { teamId: { $exists: false }, isFavorite: true },
    { $addToSet: { favoritedBy: String(owner._id) } }
  );
  await practices.updateMany(
    { teamId: { $exists: false } },
    { $set: { teamId }, $unset: { isFavorite: "" } }
  );
});

// 6. Swimmers, locations, time standards owned by members
for (const [label, Model] of [["Swimmers", Swimmer], ["Locations", Location], ["Time standards", TimeStandardsSet]]) {
  const filter = { userId: { $in: memberIds }, teamId: { $exists: false } };
  const n = await Model.collection.countDocuments(filter);
  await apply(`${label}: ${n} assigned to team`, () => Model.collection.updateMany(filter, { $set: { teamId } }));
}

// Report anything left behind (other users' data)
for (const [label, Model] of [["roster groups", RosterGroup], ["swimmers", Swimmer], ["locations", Location], ["time standards", TimeStandardsSet]]) {
  const n = await Model.collection.countDocuments({ teamId: { $exists: false } });
  if (n) log(`  note: ${n} ${label} belong to users not migrated (no team) — untouched`);
}

log("Done.");
await mongoose.disconnect();
