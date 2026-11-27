// server/scripts/assignToTeam.js
//
// Moves pre-team data (no teamId) onto an existing team — for when a coach set
// up their team through the app instead of running migrateToTeams.js.
//
// Usage:
//   node server/scripts/assignToTeam.js --owner you@example.com [--dry-run]
//        [--relabel "Gold/Platinum=Senior 3"]... [--retag-season "26/27 Season=2026–27 Season"]...
//
// --relabel OLD=NEW rewrites the roster label of matching unassigned practices
// (exact whole-label match), so old roster names map onto the team's groups.
// --retag-season OLD=NEW does the same for the practice season label.
// Both flags may be repeated.
//
// --owner is a head coach of the target team. The script assigns:
// - every practice without a teamId (legacy practices were saved under shared
//   dev ids like "default-user", not real user ids); author becomes the owner,
//   isFavorite: true → favoritedBy[owner]
// - the owner's time standards, swimmers and locations without a teamId
// It does NOT touch roster groups or seasons (set those up in the app), but it
// reports practice roster/season labels that don't match the team's setup.
// Idempotent; take a `mongodump` first.

import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import mongoose from "mongoose";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, "..", ".env") });

const { connectMongo } = await import("../db.js");
const { User, Team, RosterGroup, Season, Practice, Swimmer, Location, TimeStandardsSet } = await import("../models.js");

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
}
/** All values of a repeatable OLD=NEW flag, as [old, new] pairs. */
function pairs(name) {
  const out = [];
  process.argv.forEach((a, i) => {
    if (a !== `--${name}`) return;
    const [from, ...rest] = (process.argv[i + 1] || "").split("=");
    const to = rest.join("=");
    if (!from || !to) { console.error(`--${name} expects "OLD=NEW"`); process.exit(1); }
    out.push([from.trim(), to.trim()]);
  });
  return out;
}
const DRY = process.argv.includes("--dry-run");
const relabels = pairs("relabel");
const retags = pairs("retag-season");
const ownerEmail = arg("owner")?.toLowerCase();
if (!ownerEmail) {
  console.error("Usage: node server/scripts/assignToTeam.js --owner <email> [--dry-run]");
  process.exit(1);
}
const log = (...a) => console.log(DRY ? "[dry-run]" : "[assign]", ...a);

await connectMongo();

const owner = await User.findOne({ email: ownerEmail });
if (!owner) { console.error(`No user with email ${ownerEmail}`); process.exit(1); }
if (!owner.teamId) { console.error(`${ownerEmail} is not on a team — create the team in the app first`); process.exit(1); }
if (owner.role !== "head_coach") { console.error(`${ownerEmail} is not a head coach of their team`); process.exit(1); }
const team = await Team.findById(owner.teamId);
const teamId = team._id;
const ownerId = String(owner._id);
log(`Target team: "${team.name}" (${teamId}), owner ${ownerEmail}`);

const unassigned = { teamId: { $exists: false } };

// Practices — raw collection so the legacy isFavorite field is reachable
const practices = Practice.collection;
const pCount = await practices.countDocuments(unassigned);
const pFavs = await practices.countDocuments({ ...unassigned, isFavorite: true });
const byAuthor = await practices.aggregate([{ $match: unassigned }, { $group: { _id: "$userId", n: { $sum: 1 } } }]).toArray();
log(`Practices: ${pCount} to assign (${byAuthor.map((a) => `${a.n} from "${a._id}"`).join(", ") || "none"}), ${pFavs} favorites → your favorites`);

const groupNames = new Set(await RosterGroup.distinct("name", { teamId }));
const seasonTitles = new Set(await Season.distinct("title", { teamId }));

// Relabels / season retags (applied before assignment, only to unassigned practices)
for (const [from, to] of relabels) {
  if (!to.split("/").every((g) => groupNames.has(g))) {
    console.error(`--relabel target "${to}" is not a roster group on "${team.name}"`);
    process.exit(1);
  }
  const n = await practices.countDocuments({ ...unassigned, roster: from });
  log(`Relabel roster "${from}" → "${to}": ${n} practice(s)`);
  if (!DRY) await practices.updateMany({ ...unassigned, roster: from }, { $set: { roster: to } });
}
for (const [from, to] of retags) {
  if (!seasonTitles.has(to)) log(`  warning: "${to}" is not a season on "${team.name}"`);
  const n = await practices.countDocuments({ ...unassigned, season: from });
  log(`Retag season "${from}" → "${to}": ${n} practice(s)`);
  if (!DRY) await practices.updateMany({ ...unassigned, season: from }, { $set: { season: to } });
}

// Label checks against the team's current setup (library filters by these)
const applied = (label, map) => map.find(([f]) => f === label)?.[1] ?? label;
const rosterLabels = (await practices.distinct("roster", unassigned)).map((r) => (DRY ? applied(r, relabels) : r));
const seasonLabels = (await practices.distinct("season", unassigned)).filter(Boolean).map((s) => (DRY ? applied(s, retags) : s));
const orphanRosters = [...new Set(rosterLabels.flatMap((r) => r.split("/")))].filter((r) => !groupNames.has(r));
const orphanSeasons = seasonLabels.filter((s) => !seasonTitles.has(s));
for (const r of orphanRosters) {
  log(`  note: some practices use roster "${r}", which isn't one of the team's groups — they won't appear under a roster tab until a group with that name exists`);
}
for (const s of orphanSeasons) {
  log(`  note: some practices are tagged season "${s}", which the team has no season for — they still show under "All Seasons"`);
}

// Owner-created records
const owned = { ...unassigned, userId: ownerId };
const counts = {};
for (const [label, Model] of [["Time standards", TimeStandardsSet], ["Swimmers", Swimmer], ["Locations", Location]]) {
  counts[label] = await Model.collection.countDocuments(owned);
  log(`${label}: ${counts[label]} to assign`);
}

if (!DRY) {
  await practices.updateMany({ ...unassigned, isFavorite: true }, { $addToSet: { favoritedBy: ownerId } });
  const r = await practices.updateMany(unassigned, { $set: { teamId, userId: ownerId }, $unset: { isFavorite: "" } });
  log(`Practices assigned: ${r.modifiedCount}`);
  for (const [label, Model] of [["Time standards", TimeStandardsSet], ["Swimmers", Swimmer], ["Locations", Location]]) {
    if (!counts[label]) continue;
    const res = await Model.collection.updateMany(owned, { $set: { teamId } });
    log(`${label} assigned: ${res.modifiedCount}`);
  }
}

log("Done.");
await mongoose.disconnect();
