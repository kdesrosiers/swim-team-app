import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import crypto from "node:crypto";
import { connectMongo } from "./db.js";
// ⬇️ Alias the export so the name matches what you use below
import { Practice as PracticeModel, User, Team, Feedback, Swimmer, RosterGroup, Location, TimeStandardsSet } from "./models.js";

// ── Swimmer helper ────────────────────────────────────────────────────────────
/** After any mutation to swimmer.bestTimes, re-flag isBest per event+course. */
function flagBestTimes(swimmer) {
  const groups = {};
  swimmer.bestTimes.forEach((t, i) => {
    const key = `${t.event}||${t.course}`;
    if (!groups[key] || t.time < groups[key].time) {
      groups[key] = { time: t.time, idx: i };
    }
  });
  swimmer.bestTimes.forEach((t, i) => {
    const key = `${t.event}||${t.course}`;
    t.isBest = groups[key]?.idx === i;
  });
}
import {
  hashPassword, comparePassword, generateToken, authMiddleware, requireAdmin,
  loadMember, requireRole, COACHES, ALL_ROLES,
} from "./auth.js";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { exportPracticeToDocx } from "./exportDocx.js";
import { convertTime as _convertTime } from "./utils/swimTimeConversion.js";
import { loadAcronymsConfig } from "./acronymsConfig.js";
import {
  createTeam, buildConfig, buildSeasons, saveSeasons, getTeamAcronyms,
  renameRosterInPractices, removeGroupFromSeasons, teamSummary,
} from "./teamConfig.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.join(__dirname, ".env") });
const app = express();

// CORS configuration for multiple environments
const allowedOrigins = [
  'http://localhost:3000', // Local development
  process.env.FRONTEND_URL // Production Vercel URL
].filter(Boolean);

app.use(cors({
  origin: allowedOrigins,
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  exposedHeaders: ['Content-Disposition']
}));

app.use(express.json());

// ── Auth + tenancy guard ─────────────────────────────────────────────────────
// Every route except the public ones requires a JWT. Routes that need team data
// also go through loadMember, which sets req.teamId / req.role from the DB.
const PUBLIC_PATHS = new Set(["/health", "/api/auth/register", "/api/auth/login"]);
// Authenticated routes that work for a user who has no team yet
const NO_TEAM_PREFIXES = ["/api/auth/", "/api/users/me", "/api/teams", "/api/feedback"];

app.use((req, res, next) => {
  if (req.method === "OPTIONS" || PUBLIC_PATHS.has(req.path)) return next();
  authMiddleware(req, res, () => {
    if (NO_TEAM_PREFIXES.some((p) => req.path.startsWith(p))) return next();
    loadMember(req, res, next);
  });
});

app.get("/health", (_req, res) => res.json({ ok: true }));

if (process.env.NODE_ENV === "production" && !process.env.JWT_SECRET) {
  throw new Error("JWT_SECRET must be set in production");
}

await connectMongo();
// Global acronyms file is now only the default seed for newly created teams
await loadAcronymsConfig();

// ── Helpers ──────────────────────────────────────────────────────────────────

/** Shared error responder: validation → 400, bad id → 404, else 500. */
function sendError(res, e, fallback) {
  if (e?.name === "ValidationError") {
    const details = Object.values(e.errors).map((err) => err.message);
    return res.status(400).json({ error: "Validation failed", details });
  }
  if (e?.name === "CastError") {
    return res.status(404).json({ error: "Not found" });
  }
  if (e?.code === 11000) {
    return res.status(409).json({ error: "A record with that name already exists" });
  }
  if (e?.status === 400) {
    return res.status(400).json({ error: e.message });
  }
  console.error(e);
  res.status(500).json({ error: fallback });
}

/** User fields returned to the client (never the password). */
function userResponse(user, team) {
  return {
    _id: user._id,
    firstName: user.firstName,
    lastName: user.lastName,
    email: user.email,
    phone: user.phone,
    username: user.username,
    exportDirectory: user.exportDirectory,
    subscription: user.subscription,
    isAdmin: user.isAdmin,
    permissions: user.permissions,
    lastLogin: user.lastLogin,
    role: user.teamId ? user.role : null,
    defaultRosterGroup: user.defaultRosterGroup || null,
    mustChangePassword: !!user.mustChangePassword,
    team: teamSummary(team),
  };
}

/** Random temporary password for accounts created by a head coach. */
function generateTempPassword() {
  return crypto.randomBytes(9).toString("base64url"); // 12 chars
}

/** Throws 400 unless groupId is empty or a roster group on this team. */
async function assertGroupInTeam(groupId, teamId) {
  if (!groupId) return;
  const exists = await RosterGroup.exists({ _id: groupId, teamId });
  if (!exists) {
    const err = new Error("Roster group not found on this team");
    err.status = 400;
    throw err;
  }
}

/** True if the team has an active head coach other than userId. */
async function hasOtherHeadCoach(teamId, userId) {
  const count = await User.countDocuments({
    teamId, role: "head_coach", isActive: true, _id: { $ne: userId },
  });
  return count > 0;
}

// ========== AUTH ENDPOINTS ==========

// REGISTER a new user — always creates a new team with the user as head coach.
// Coaches join an existing team only when its head coach creates their account.
app.post("/api/auth/register", async (req, res) => {
  let team = null;
  try {
    const { firstName, lastName, email, phone, username, password, teamName, teamAbbreviation } = req.body;

    // Validation
    if (!firstName || !lastName || !email || !username || !password) {
      return res.status(400).json({ error: "All required fields must be provided" });
    }
    if (!teamName || !teamName.trim()) {
      return res.status(400).json({ error: "Team name is required" });
    }

    if (password.length < 8) {
      return res.status(400).json({ error: "Password must be at least 8 characters" });
    }

    // Check if user already exists
    const existingUser = await User.findOne({ $or: [{ email: email.toLowerCase() }, { username }] });
    if (existingUser) {
      if (existingUser.email === email.toLowerCase()) {
        return res.status(400).json({ error: "Email already registered" });
      }
      return res.status(400).json({ error: "Username already taken" });
    }

    // Hash password
    const hashedPassword = await hashPassword(password);

    // Create team first, then the user. No transaction (local Mongo may not be
    // a replica set), so roll the team back if the user insert fails.
    team = await createTeam({ name: teamName.trim(), abbreviation: teamAbbreviation });

    const user = new User({
      firstName,
      lastName,
      email,
      phone: phone || undefined,
      username,
      password: hashedPassword,
      teamId: team._id,
      role: "head_coach",
      lastLogin: new Date(),
      subscription: {
        type: "free",
        status: "trial",
        startDate: new Date(),
        renewDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000), // 30 days trial
      },
    });

    await user.save();

    // Generate token
    const token = generateToken(user);

    res.status(201).json({ user: userResponse(user, team), token });
  } catch (error) {
    if (team) await Team.deleteOne({ _id: team._id }).catch(() => {});
    if (error.name === "ValidationError") return sendError(res, error);
    console.error("Registration error:", error);
    res.status(500).json({ error: "Registration failed", detail: error.message });
  }
});

// LOGIN user
app.post("/api/auth/login", async (req, res) => {
  try {
    const { emailOrUsername, password } = req.body;

    if (!emailOrUsername || !password) {
      return res.status(400).json({ error: "Email/username and password are required" });
    }

    // Find user by email or username
    const user = await User.findOne({
      $or: [{ email: emailOrUsername.toLowerCase() }, { username: emailOrUsername }],
    });

    if (!user) {
      return res.status(401).json({ error: "Invalid credentials" });
    }

    // Check if user is active
    if (!user.isActive) {
      return res.status(403).json({ error: "Account is deactivated" });
    }

    // Verify password
    const isPasswordValid = await comparePassword(password, user.password);
    if (!isPasswordValid) {
      return res.status(401).json({ error: "Invalid credentials" });
    }

    // Update last login
    user.lastLogin = new Date();
    await user.save();

    const team = user.teamId ? await Team.findById(user.teamId) : null;

    // Generate token
    const token = generateToken(user);

    res.json({ user: userResponse(user, team), token });
  } catch (error) {
    console.error("Login error:", error);
    res.status(500).json({ error: "Login failed", detail: error.message });
  }
});

// GET current user profile (protected)
app.get("/api/auth/me", async (req, res) => {
  try {
    const user = await User.findById(req.user.userId);
    if (!user) {
      return res.status(404).json({ error: "User not found" });
    }
    const team = user.teamId ? await Team.findById(user.teamId) : null;
    res.json(userResponse(user, team));
  } catch (error) {
    console.error("Get user error:", error);
    res.status(500).json({ error: "Failed to get user", detail: error.message });
  }
});

// CHANGE PASSWORD (also clears the forced-change flag on temp passwords)
app.post("/api/auth/change-password", async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword) {
      return res.status(400).json({ error: "Current and new password are required" });
    }
    if (newPassword.length < 8) {
      return res.status(400).json({ error: "Password must be at least 8 characters" });
    }

    const user = await User.findById(req.user.userId);
    if (!user) return res.status(404).json({ error: "User not found" });

    const ok = await comparePassword(currentPassword, user.password);
    if (!ok) return res.status(400).json({ error: "Current password is incorrect" });

    user.password = await hashPassword(newPassword);
    user.mustChangePassword = false;
    await user.save();

    const team = user.teamId ? await Team.findById(user.teamId) : null;
    res.json({ user: userResponse(user, team) });
  } catch (e) {
    sendError(res, e, "Failed to change password");
  }
});

// UPDATE own profile (export directory, personal default roster group)
app.put("/api/users/me", async (req, res) => {
  try {
    const user = await User.findById(req.user.userId);
    if (!user) {
      return res.status(404).json({ error: "User not found" });
    }

    if ("exportDirectory" in req.body) user.exportDirectory = req.body.exportDirectory;

    if ("defaultRosterGroup" in req.body) {
      const groupId = req.body.defaultRosterGroup || null;
      if (groupId) {
        // Must be an active group on the user's own team
        const ok = user.teamId && await RosterGroup.exists({ _id: groupId, teamId: user.teamId, isActive: { $ne: false } });
        if (!ok) return res.status(400).json({ error: "Roster group not found on your team" });
      }
      user.defaultRosterGroup = groupId;
    }

    await user.save();
    const team = user.teamId ? await Team.findById(user.teamId) : null;
    res.json(userResponse(user, team));
  } catch (error) {
    sendError(res, error, "Failed to update user");
  }
});

// ========== TEAM ENDPOINTS ==========

// CREATE a team for a signed-in user who has none (e.g. removed from a team)
app.post("/api/teams", async (req, res) => {
  try {
    const user = await User.findById(req.user.userId);
    if (!user) return res.status(404).json({ error: "User not found" });
    if (user.teamId) return res.status(400).json({ error: "You already belong to a team" });

    const { name, abbreviation } = req.body;
    if (!name || !name.trim()) return res.status(400).json({ error: "Team name is required" });

    const team = await createTeam({ name: name.trim(), abbreviation });
    user.teamId = team._id;
    user.role = "head_coach";
    user.defaultRosterGroup = null;
    await user.save();

    res.status(201).json({ user: userResponse(user, team), token: generateToken(user) });
  } catch (e) {
    sendError(res, e, "Failed to create team");
  }
});

// GET the caller's team
app.get("/api/team", async (req, res) => {
  try {
    const team = await Team.findById(req.teamId);
    if (!team) return res.status(404).json({ error: "Team not found" });
    res.json({
      ...teamSummary(team),
      settings: team.settings,
      role: req.role,
    });
  } catch (e) {
    sendError(res, e, "Failed to fetch team");
  }
});

// UPDATE team info / settings / onboarding progress
app.put("/api/team", requireRole("head_coach"), async (req, res) => {
  try {
    const team = await Team.findById(req.teamId);
    if (!team) return res.status(404).json({ error: "Team not found" });

    const { name, abbreviation, settings, onboarding } = req.body;
    if (name !== undefined) team.name = name;
    if (abbreviation !== undefined) team.abbreviation = abbreviation;
    if (settings?.defaultPool !== undefined) team.settings.defaultPool = settings.defaultPool;
    if (settings?.defaultRosterGroup !== undefined) {
      await assertGroupInTeam(settings.defaultRosterGroup, req.teamId);
      team.settings.defaultRosterGroup = settings.defaultRosterGroup || null;
    }
    if (onboarding?.step !== undefined) team.onboarding.step = onboarding.step;
    if (onboarding?.completed !== undefined) team.onboarding.completed = !!onboarding.completed;

    await team.save();
    res.json({ ...teamSummary(team), settings: team.settings, role: req.role });
  } catch (e) {
    sendError(res, e, "Failed to update team");
  }
});

// ---- Members (head coach only) ----

const MEMBER_FIELDS = "firstName lastName email username role isActive lastLogin mustChangePassword createdAt";

app.get("/api/team/members", requireRole("head_coach"), async (req, res) => {
  try {
    const members = await User.find({ teamId: req.teamId, isActive: true })
      .select(MEMBER_FIELDS)
      .sort({ lastName: 1, firstName: 1 });
    res.json(members);
  } catch (e) {
    sendError(res, e, "Failed to fetch members");
  }
});

// CREATE a coach account on this team. Returns the temporary password once.
app.post("/api/team/members", requireRole("head_coach"), async (req, res) => {
  try {
    const { firstName, lastName, email, role = "assistant" } = req.body;
    if (!firstName || !lastName || !email) {
      return res.status(400).json({ error: "First name, last name, and email are required" });
    }
    if (!ALL_ROLES.includes(role)) {
      return res.status(400).json({ error: "Invalid role" });
    }

    const normalized = email.trim().toLowerCase();
    const existing = await User.findOne({ $or: [{ email: normalized }, { username: normalized }] });
    if (existing) {
      return res.status(400).json({ error: "An account with that email already exists" });
    }

    const tempPassword = generateTempPassword();
    const user = await User.create({
      firstName,
      lastName,
      email: normalized,
      username: normalized,
      password: await hashPassword(tempPassword),
      teamId: req.teamId,
      role,
      mustChangePassword: true,
    });

    const member = await User.findById(user._id).select(MEMBER_FIELDS);
    res.status(201).json({ member, tempPassword });
  } catch (e) {
    sendError(res, e, "Failed to create member");
  }
});

// CHANGE a member's role
app.put("/api/team/members/:id", requireRole("head_coach"), async (req, res) => {
  try {
    const { role } = req.body;
    if (!ALL_ROLES.includes(role)) return res.status(400).json({ error: "Invalid role" });

    const member = await User.findOne({ _id: req.params.id, teamId: req.teamId, isActive: true });
    if (!member) return res.status(404).json({ error: "Member not found" });

    if (member.role === "head_coach" && role !== "head_coach" && !(await hasOtherHeadCoach(req.teamId, member._id))) {
      return res.status(400).json({ error: "A team must keep at least one head coach" });
    }

    member.role = role;
    await member.save();
    res.json(await User.findById(member._id).select(MEMBER_FIELDS));
  } catch (e) {
    sendError(res, e, "Failed to update member");
  }
});

// RESET a member's password to a new temporary one
app.post("/api/team/members/:id/reset-password", requireRole("head_coach"), async (req, res) => {
  try {
    const member = await User.findOne({ _id: req.params.id, teamId: req.teamId, isActive: true });
    if (!member) return res.status(404).json({ error: "Member not found" });

    const tempPassword = generateTempPassword();
    member.password = await hashPassword(tempPassword);
    member.mustChangePassword = true;
    await member.save();
    res.json({ tempPassword });
  } catch (e) {
    sendError(res, e, "Failed to reset password");
  }
});

// REMOVE a member from the team (deactivates the account)
app.delete("/api/team/members/:id", requireRole("head_coach"), async (req, res) => {
  try {
    const member = await User.findOne({ _id: req.params.id, teamId: req.teamId, isActive: true });
    if (!member) return res.status(404).json({ error: "Member not found" });

    if (member.role === "head_coach" && !(await hasOtherHeadCoach(req.teamId, member._id))) {
      return res.status(400).json({ error: "A team must keep at least one head coach" });
    }

    member.teamId = null;
    member.defaultRosterGroup = null;
    member.isActive = false;
    await member.save();
    res.json({ message: "Member removed" });
  } catch (e) {
    sendError(res, e, "Failed to remove member");
  }
});

// ========== PRACTICES ENDPOINTS ==========

/** Fields clients may never set directly on a practice. */
function practiceBody(body) {
  const { _id, teamId, userId, favoritedBy, isFavorite, createdAt, ...rest } = body || {};
  return rest;
}

/** Shape a practice for the caller: computed isFavorite, no favoritedBy list. */
function practiceForUser(doc, userId) {
  const p = typeof doc.toObject === "function" ? doc.toObject() : doc;
  const { favoritedBy = [], ...rest } = p;
  return { ...rest, isFavorite: favoritedBy.includes(String(userId)) };
}

// LIST practices by roster/date with paging & optional text search
app.get("/api/practices", async (req, res) => {
  try {
    const { roster = "", season = "", q = "", page = 1, limit = 20 } = req.query;
    const where = { teamId: req.teamId };
    if (roster) {
      const r = roster.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      where.roster = { $regex: `(^|\\/)${r}(\\/|$)`, $options: "i" };
    }
    if (season) where.season = season;
    if (q) {
      const s = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      where.$or = [
        { title: { $regex: s, $options: "i" } },
        { "sections.text": { $regex: s, $options: "i" } },
      ];
    }

    const p = Math.max(1, parseInt(page, 10) || 1);
    const lim = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));

    const [items, total] = await Promise.all([
      PracticeModel.find(where)
        .sort({ date: -1 }) // newest first
        .skip((p - 1) * lim)
        .limit(lim)
        .lean(),
      PracticeModel.countDocuments(where),
    ]);

    res.json({ items: items.map((it) => practiceForUser(it, req.user.userId)), total, page: p, limit: lim });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to list practices" });
  }
});

// READ one
app.get("/api/practices/:id", async (req, res) => {
  try {
    const doc = await PracticeModel.findOne({ _id: req.params.id, teamId: req.teamId });
    if (!doc) return res.status(404).json({ error: "Not found" });
    res.json(practiceForUser(doc, req.user.userId));
  } catch (e) {
    sendError(res, e, "Failed to fetch practice");
  }
});

// CREATE
app.post("/api/practices", requireRole(...COACHES), async (req, res) => {
  try {
    const created = await PracticeModel.create({
      ...practiceBody(req.body),
      teamId: req.teamId,
      userId: String(req.user.userId),
    });
    res.status(201).json(practiceForUser(created, req.user.userId));
  } catch (e) {
    sendError(res, e, "Failed to create practice");
  }
});

// UPDATE practice (including notes) — any coach on the team
app.put("/api/practices/:id", requireRole(...COACHES), async (req, res) => {
  try {
    const updated = await PracticeModel.findOneAndUpdate(
      { _id: req.params.id, teamId: req.teamId },
      practiceBody(req.body),
      { new: true, runValidators: true }
    );
    if (!updated) {
      return res.status(404).json({ error: "Practice not found" });
    }
    res.json(practiceForUser(updated, req.user.userId));
  } catch (e) {
    sendError(res, e, "Failed to update practice");
  }
});

// DELETE practice — any coach on the team
app.delete("/api/practices/:id", requireRole(...COACHES), async (req, res) => {
  try {
    const result = await PracticeModel.deleteOne({ _id: req.params.id, teamId: req.teamId });
    if (!result.deletedCount) return res.status(404).json({ error: "Practice not found" });
    res.json({ message: "Practice deleted" });
  } catch (e) {
    sendError(res, e, "Failed to delete practice");
  }
});

// TOGGLE favorite for the current user
app.put("/api/practices/:id/favorite", async (req, res) => {
  try {
    const uid = String(req.user.userId);
    const practice = await PracticeModel.findOne({ _id: req.params.id, teamId: req.teamId }).select("favoritedBy");
    if (!practice) {
      return res.status(404).json({ error: "Practice not found" });
    }

    const isFavorite = !practice.favoritedBy.includes(uid);
    await PracticeModel.updateOne(
      { _id: practice._id },
      isFavorite ? { $addToSet: { favoritedBy: uid } } : { $pull: { favoritedBy: uid } }
    );

    res.json({ isFavorite });
  } catch (e) {
    sendError(res, e, "Failed to toggle favorite");
  }
});

// EXPORT DOCX
app.post("/api/export/docx", async (req, res) => {
  try {
    const { buffer, filename } = await exportPracticeToDocx(req.body);
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.send(buffer);
  } catch (e) {
    console.error("Export failed:", e);
    res.status(500).json({ error: "Export failed", detail: String(e?.message || e) });
  }
});

// ========== TEAM CONFIG (rosters / seasons / acronyms) ==========

// CONFIG — read-only view built from the team's roster groups and seasons.
// Roster groups are edited through /api/roster-groups.
app.get("/api/config", async (req, res) => {
  try {
    res.json(await buildConfig(req.teamId, req.member.defaultRosterGroup));
  } catch (e) {
    sendError(res, e, "Failed to load config");
  }
});

// SEASONS
app.get("/api/seasons", async (req, res) => {
  try {
    res.json(await buildSeasons(req.teamId));
  } catch (e) {
    sendError(res, e, "Failed to load seasons");
  }
});
app.put("/api/seasons", requireRole("head_coach"), async (req, res) => {
  try {
    res.json(await saveSeasons(req.teamId, req.body));
  } catch (e) {
    if (e.status === 400) {
      return res.status(400).json({ error: "Failed to save seasons config", detail: e.message });
    }
    sendError(res, e, "Failed to save seasons");
  }
});

// ACRONYMS
app.get("/api/acronyms", async (req, res) => {
  try {
    res.json(await getTeamAcronyms(req.teamId));
  } catch (e) {
    sendError(res, e, "Failed to load acronyms");
  }
});
app.put("/api/acronyms", requireRole("head_coach"), async (req, res) => {
  try {
    const { strokes = {}, styles = {} } = req.body || {};
    const valid = (obj) =>
      obj && typeof obj === "object" &&
      Object.values(obj).every((v) => Array.isArray(v) && v.every((a) => typeof a === "string"));
    if (!valid(strokes) || !valid(styles)) {
      return res.status(400).json({ error: "Failed to save acronyms config", detail: "strokes/styles must map names to string arrays" });
    }
    await Team.updateOne({ _id: req.teamId }, { $set: { "acronyms.strokes": strokes, "acronyms.styles": styles } });
    res.json(await getTeamAcronyms(req.teamId));
  } catch (e) {
    sendError(res, e, "Failed to save acronyms");
  }
});

// FEEDBACK
app.post("/api/feedback", async (req, res) => {
  try {
    const userId = String(req.user.userId);
    const { message, page } = req.body;

    if (!message) {
      return res.status(400).json({ error: "Feedback message is required" });
    }

    const author = await User.findById(userId).select("teamId");

    const feedback = await Feedback.create({
      userId,
      teamId: author?.teamId || undefined,
      message,
      page: page || "unknown",
    });

    res.status(201).json(feedback);
  } catch (e) {
    sendError(res, e, "Failed to save feedback");
  }
});

// GET all feedback with optional filtering (platform admin only)
app.get("/api/feedback", requireAdmin, async (req, res) => {
  try {
    const { status, page = 1, limit = 20, sort = "-createdAt" } = req.query;
    const skip = (page - 1) * limit;

    const filter = {};
    if (status) {
      filter.status = status;
    }

    const feedbacks = await Feedback.find(filter)
      .sort(sort)
      .skip(skip)
      .limit(Number(limit));

    const total = await Feedback.countDocuments(filter);

    res.json({
      items: feedbacks,
      total,
      page: Number(page),
      limit: Number(limit),
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to fetch feedback" });
  }
});

// GET single feedback by ID (platform admin only)
app.get("/api/feedback/:id", requireAdmin, async (req, res) => {
  try {
    const feedback = await Feedback.findById(req.params.id);
    if (!feedback) {
      return res.status(404).json({ error: "Feedback not found" });
    }
    res.json(feedback);
  } catch (e) {
    sendError(res, e, "Failed to fetch feedback");
  }
});

// UPDATE feedback status and notes (platform admin only)
app.put("/api/feedback/:id", requireAdmin, async (req, res) => {
  try {
    const { status, notes } = req.body;
    const update = { updatedAt: new Date() };

    if (status) {
      update.status = status;
    }
    if (notes !== undefined) {
      update.notes = notes;
    }

    const feedback = await Feedback.findByIdAndUpdate(
      req.params.id,
      update,
      { new: true, runValidators: true }
    );

    if (!feedback) {
      return res.status(404).json({ error: "Feedback not found" });
    }

    res.json(feedback);
  } catch (e) {
    sendError(res, e, "Failed to update feedback");
  }
});

// ========== ROSTER GROUP ENDPOINTS ==========

// GET all roster groups
app.get("/api/roster-groups", async (req, res) => {
  try {
    const groups = await RosterGroup.find({ teamId: req.teamId }).sort({ displayOrder: 1, name: 1 });
    res.json(groups);
  } catch (e) {
    sendError(res, e, "Failed to fetch roster groups");
  }
});

// CREATE roster group
app.post("/api/roster-groups", requireRole("head_coach"), async (req, res) => {
  try {
    const { name, description, displayOrder, color, warmup } = req.body;

    if (!name || !name.trim()) {
      return res.status(400).json({ error: "Roster group name is required" });
    }
    if (name.includes("/")) {
      return res.status(400).json({ error: "Roster group names cannot contain \"/\"" });
    }

    const group = new RosterGroup({
      teamId: req.teamId,
      userId: String(req.user.userId),
      name: name.trim(),
      description: description || undefined,
      displayOrder: displayOrder || 0,
      color: color || undefined,
      warmup: warmup || "",
    });

    await group.save();
    res.status(201).json(group);
  } catch (e) {
    sendError(res, e, "Failed to create roster group");
  }
});

// UPDATE roster group (renames cascade into practice roster labels)
app.put("/api/roster-groups/:id", requireRole("head_coach"), async (req, res) => {
  try {
    const { name, description, displayOrder, color, isActive, warmup } = req.body;

    const group = await RosterGroup.findOne({ _id: req.params.id, teamId: req.teamId });
    if (!group) {
      return res.status(404).json({ error: "Roster group not found" });
    }

    const oldName = group.name;
    if (name !== undefined) {
      const trimmed = String(name).trim();
      if (!trimmed) return res.status(400).json({ error: "Roster group name is required" });
      if (trimmed.includes("/")) return res.status(400).json({ error: "Roster group names cannot contain \"/\"" });
      group.name = trimmed;
    }
    if (description !== undefined) group.description = description;
    if (displayOrder !== undefined) group.displayOrder = displayOrder;
    if (color !== undefined) group.color = color;
    if (isActive !== undefined) group.isActive = isActive;
    if (warmup !== undefined) group.warmup = warmup;

    await group.save();
    if (group.name !== oldName) {
      await renameRosterInPractices(req.teamId, oldName, group.name);
    }
    res.json(group);
  } catch (e) {
    sendError(res, e, "Failed to update roster group");
  }
});

// DELETE roster group (blocked while swimmers are assigned)
app.delete("/api/roster-groups/:id", requireRole("head_coach"), async (req, res) => {
  try {
    const group = await RosterGroup.findOne({ _id: req.params.id, teamId: req.teamId });
    if (!group) {
      return res.status(404).json({ error: "Roster group not found" });
    }

    const swimmerCount = await Swimmer.countDocuments({ teamId: req.teamId, group: group._id });
    if (swimmerCount > 0) {
      return res.status(409).json({
        error: `${swimmerCount} swimmer(s) are still assigned to "${group.name}". Move them to another group first.`,
      });
    }

    await RosterGroup.deleteOne({ _id: group._id });
    await removeGroupFromSeasons(req.teamId, group._id);
    await Team.updateOne(
      { _id: req.teamId, "settings.defaultRosterGroup": group._id },
      { $set: { "settings.defaultRosterGroup": null } }
    );
    await User.updateMany(
      { teamId: req.teamId, defaultRosterGroup: group._id },
      { $set: { defaultRosterGroup: null } }
    );
    res.json({ message: "Roster group deleted successfully" });
  } catch (e) {
    sendError(res, e, "Failed to delete roster group");
  }
});

// ========== LOCATION ENDPOINTS ==========

// GET all locations
app.get("/api/locations", requireRole(...COACHES), async (req, res) => {
  try {
    const locations = await Location.find({ teamId: req.teamId }).sort({ name: 1 });
    res.json(locations);
  } catch (e) {
    sendError(res, e, "Failed to fetch locations");
  }
});

// CREATE location
app.post("/api/locations", requireRole(...COACHES), async (req, res) => {
  try {
    const { name, address, poolType, description } = req.body;

    if (!name) {
      return res.status(400).json({ error: "Location name is required" });
    }

    const location = new Location({
      teamId: req.teamId,
      userId: String(req.user.userId),
      name,
      address: address || undefined,
      poolType: poolType || undefined,
      description: description || undefined,
    });

    await location.save();
    res.status(201).json(location);
  } catch (e) {
    sendError(res, e, "Failed to create location");
  }
});

// UPDATE location
app.put("/api/locations/:id", requireRole(...COACHES), async (req, res) => {
  try {
    const { name, address, poolType, description, isActive } = req.body;

    const location = await Location.findOne({ _id: req.params.id, teamId: req.teamId });
    if (!location) {
      return res.status(404).json({ error: "Location not found" });
    }

    if (name) location.name = name;
    if (address !== undefined) location.address = address;
    if (poolType !== undefined) location.poolType = poolType;
    if (description !== undefined) location.description = description;
    if (isActive !== undefined) location.isActive = isActive;

    await location.save();
    res.json(location);
  } catch (e) {
    sendError(res, e, "Failed to update location");
  }
});

// DELETE location
app.delete("/api/locations/:id", requireRole(...COACHES), async (req, res) => {
  try {
    const result = await Location.deleteOne({ _id: req.params.id, teamId: req.teamId });
    if (!result.deletedCount) {
      return res.status(404).json({ error: "Location not found" });
    }
    res.json({ message: "Location deleted successfully" });
  } catch (e) {
    sendError(res, e, "Failed to delete location");
  }
});

// ========== SWIMMER ENDPOINTS ==========
// Swimmer records contain minors' personal info — coaches only, never viewers.

const findSwimmer = (req) => Swimmer.findOne({ _id: req.params.id, teamId: req.teamId });

// GET all swimmers
app.get("/api/swimmers", requireRole(...COACHES), async (req, res) => {
  try {
    const { group, active, search } = req.query;

    const query = { teamId: req.teamId };
    if (group) query.group = group;
    if (active !== undefined) query.active = active === "true";

    if (search) {
      const re = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      query.$or = [{ firstName: re }, { lastName: re }];
    }

    const swimmers = await Swimmer.find(query)
      .populate("group", "name color")
      .sort({ lastName: 1, firstName: 1 });

    res.json(swimmers);
  } catch (e) {
    sendError(res, e, "Failed to fetch swimmers");
  }
});

// GET single swimmer (full doc with embedded bestTimes)
app.get("/api/swimmers/:id", requireRole(...COACHES), async (req, res) => {
  try {
    const swimmer = await findSwimmer(req).populate("group", "name color");
    if (!swimmer) return res.status(404).json({ error: "Swimmer not found" });
    res.json(swimmer);
  } catch (e) {
    sendError(res, e, "Failed to fetch swimmer");
  }
});

// CREATE swimmer
app.post("/api/swimmers", requireRole(...COACHES), async (req, res) => {
  try {
    const { firstName, lastName, dob, gender, graduationYear, group, usaSwimmingId, contact, notes } = req.body;

    if (!firstName || !lastName || !dob) {
      return res.status(400).json({ error: "firstName, lastName, and dob are required" });
    }
    await assertGroupInTeam(group, req.teamId);

    const swimmer = new Swimmer({
      teamId: req.teamId,
      userId: String(req.user.userId),
      firstName, lastName, dob, gender,
      graduationYear: graduationYear || undefined,
      group: group || undefined,
      usaSwimmingId: usaSwimmingId || undefined,
      contact: contact || undefined,
      notes: notes || undefined,
    });

    await swimmer.save();
    await swimmer.populate("group", "name color");
    res.status(201).json(swimmer);
  } catch (e) {
    sendError(res, e, "Failed to create swimmer");
  }
});

// UPDATE swimmer info / contact / notes (NOT bestTimes)
app.put("/api/swimmers/:id", requireRole(...COACHES), async (req, res) => {
  try {
    const swimmer = await findSwimmer(req);
    if (!swimmer) return res.status(404).json({ error: "Swimmer not found" });

    if ("group" in req.body) await assertGroupInTeam(req.body.group, req.teamId);

    const allowed = ["firstName", "lastName", "dob", "gender", "graduationYear", "group", "active", "usaSwimmingId", "contact", "notes"];
    allowed.forEach(key => {
      if (key in req.body) swimmer[key] = req.body[key];
    });

    await swimmer.save();
    await swimmer.populate("group", "name color");
    res.json(swimmer);
  } catch (e) {
    sendError(res, e, "Failed to update swimmer");
  }
});

// DELETE swimmer (soft delete)
app.delete("/api/swimmers/:id", requireRole(...COACHES), async (req, res) => {
  try {
    const swimmer = await findSwimmer(req);
    if (!swimmer) return res.status(404).json({ error: "Swimmer not found" });

    swimmer.active = false;
    await swimmer.save();
    res.json({ message: "Swimmer deactivated" });
  } catch (e) {
    sendError(res, e, "Failed to delete swimmer");
  }
});

// ========== EMBEDDED BEST TIME ENDPOINTS ==========

// POST /api/swimmers/:id/times — add a time entry
app.post("/api/swimmers/:id/times", requireRole(...COACHES), async (req, res) => {
  try {
    const swimmer = await findSwimmer(req);
    if (!swimmer) return res.status(404).json({ error: "Swimmer not found" });

    const { event, course, time, meetName, date } = req.body;
    if (!event || !course || time == null) {
      return res.status(400).json({ error: "event, course, and time are required" });
    }

    swimmer.bestTimes.push({ event, course, time, meetName, date, isManual: true });
    flagBestTimes(swimmer);
    await swimmer.save();
    await swimmer.populate("group", "name color");
    res.status(201).json(swimmer);
  } catch (e) {
    sendError(res, e, "Failed to add time");
  }
});

// PUT /api/swimmers/:id/times/:timeId — edit a time entry
app.put("/api/swimmers/:id/times/:timeId", requireRole(...COACHES), async (req, res) => {
  try {
    const swimmer = await findSwimmer(req);
    if (!swimmer) return res.status(404).json({ error: "Swimmer not found" });

    const entry = swimmer.bestTimes.id(req.params.timeId);
    if (!entry) return res.status(404).json({ error: "Time entry not found" });

    const { event, course, time, meetName, date } = req.body;
    if (event !== undefined) entry.event = event;
    if (course !== undefined) entry.course = course;
    if (time !== undefined) entry.time = time;
    if (meetName !== undefined) entry.meetName = meetName;
    if (date !== undefined) entry.date = date;

    flagBestTimes(swimmer);
    await swimmer.save();
    await swimmer.populate("group", "name color");
    res.json(swimmer);
  } catch (e) {
    sendError(res, e, "Failed to update time");
  }
});

// DELETE /api/swimmers/:id/times/:timeId — delete a time entry
app.delete("/api/swimmers/:id/times/:timeId", requireRole(...COACHES), async (req, res) => {
  try {
    const swimmer = await findSwimmer(req);
    if (!swimmer) return res.status(404).json({ error: "Swimmer not found" });

    const entry = swimmer.bestTimes.id(req.params.timeId);
    if (!entry) return res.status(404).json({ error: "Time entry not found" });

    entry.deleteOne();
    flagBestTimes(swimmer);
    await swimmer.save();
    await swimmer.populate("group", "name color");
    res.json(swimmer);
  } catch (e) {
    sendError(res, e, "Failed to delete time");
  }
});

// ── Time Conversion ──────────────────────────────────────────────────────────

app.post("/api/times/convert", async (req, res) => {
  try {
    const { time, fromCourse, toCourse, stroke, distance } = req.body;
    if (!time || !fromCourse || !toCourse || !stroke || !distance) {
      return res.status(400).json({ error: "time, fromCourse, toCourse, stroke, and distance are required" });
    }
    const result = _convertTime(time, fromCourse, toCourse, stroke, distance);
    res.json({
      originalTime: time,
      convertedTime: result.convertedTime,
      factor: result.factor,
      method: result.method,
    });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// ── Time Standards ───────────────────────────────────────────────────────────

app.get("/api/time-standards", requireRole(...COACHES), async (req, res) => {
  try {
    const sets = await TimeStandardsSet.find({ teamId: req.teamId }).sort({ name: 1 });
    res.json(sets);
  } catch (e) {
    sendError(res, e, "Failed to fetch time standards");
  }
});

app.post("/api/time-standards", requireRole(...COACHES), async (req, res) => {
  try {
    const { name, organization, standardLevels, events, entries } = req.body;
    if (!name) {
      return res.status(400).json({ error: "name is required" });
    }
    const set = new TimeStandardsSet({
      teamId: req.teamId,
      userId: String(req.user.userId),
      name,
      organization: organization || "",
      standardLevels: standardLevels || ["AAAA", "AAA", "AA", "A", "BB", "B"],
      events: events || [],
      entries: entries || [],
    });
    await set.save();
    res.status(201).json(set);
  } catch (e) {
    sendError(res, e, "Failed to create time standards set");
  }
});

app.put("/api/time-standards/:id", requireRole(...COACHES), async (req, res) => {
  try {
    const set = await TimeStandardsSet.findOne({ _id: req.params.id, teamId: req.teamId });
    if (!set) return res.status(404).json({ error: "Time standards set not found" });

    const { name, organization, standardLevels, events, entries } = req.body;
    if (name !== undefined) set.name = name;
    if (organization !== undefined) set.organization = organization;
    if (standardLevels !== undefined) set.standardLevels = standardLevels;
    if (events !== undefined) set.events = events;
    if (entries !== undefined) set.entries = entries;

    await set.save();
    res.json(set);
  } catch (e) {
    sendError(res, e, "Failed to update time standards set");
  }
});

app.delete("/api/time-standards/:id", requireRole(...COACHES), async (req, res) => {
  try {
    const result = await TimeStandardsSet.deleteOne({ _id: req.params.id, teamId: req.teamId });
    if (!result.deletedCount) return res.status(404).json({ error: "Time standards set not found" });
    res.json({ message: "Deleted successfully" });
  } catch (e) {
    sendError(res, e, "Failed to delete time standards set");
  }
});

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log(`API listening on http://localhost:${PORT}`));
