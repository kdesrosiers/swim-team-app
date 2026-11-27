// server/auth.js
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { User } from "./models.js";

// Environment variables (should be in .env). Read lazily: ES module imports are
// hoisted, so this file is evaluated before index.js calls dotenv.config().
const DEV_FALLBACK_SECRET = "your-secret-key-change-this-in-production";
function jwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (secret) return secret;
  if (process.env.NODE_ENV === "production") {
    // A guessable secret would let anyone forge tokens for any team
    throw new Error("JWT_SECRET must be set in production");
  }
  return DEV_FALLBACK_SECRET;
}
const jwtExpiresIn = () => process.env.JWT_EXPIRES_IN || "7d";

/**
 * Hash a password using bcrypt
 * @param {string} password - Plain text password
 * @returns {Promise<string>} - Hashed password
 */
export async function hashPassword(password) {
  const salt = await bcrypt.genSalt(10);
  return bcrypt.hash(password, salt);
}

/**
 * Compare a plain text password with a hashed password
 * @param {string} password - Plain text password
 * @param {string} hashedPassword - Hashed password
 * @returns {Promise<boolean>} - True if passwords match
 */
export async function comparePassword(password, hashedPassword) {
  return bcrypt.compare(password, hashedPassword);
}

/**
 * Generate a JWT token for a user
 * @param {object} user - User object
 * @returns {string} - JWT token
 */
export function generateToken(user) {
  const payload = {
    userId: user._id,
    username: user.username,
    email: user.email,
    isAdmin: user.isAdmin || false,
    permissions: user.permissions || [],
    // Convenience only — loadMember re-reads team/role from the DB on every request
    teamId: user.teamId || null,
    role: user.role,
  };

  return jwt.sign(payload, jwtSecret(), {
    expiresIn: jwtExpiresIn(),
  });
}

/**
 * Verify and decode a JWT token
 * @param {string} token - JWT token
 * @returns {object|null} - Decoded token payload or null if invalid
 */
export function verifyToken(token) {
  try {
    return jwt.verify(token, jwtSecret());
  } catch (error) {
    return null;
  }
}

/**
 * Middleware to authenticate requests using JWT
 */
export function authMiddleware(req, res, next) {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({ error: "No token provided" });
  }

  const token = authHeader.substring(7); // Remove "Bearer " prefix
  const decoded = verifyToken(token);

  if (!decoded) {
    return res.status(401).json({ error: "Invalid or expired token" });
  }

  // Attach user info to request
  req.user = decoded;
  next();
}

/**
 * Middleware to check if user has specific permission
 * @param {string} permission - Required permission
 */
export function requirePermission(permission) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: "Authentication required" });
    }

    if (!req.user.permissions.includes(permission) && !req.user.permissions.includes("admin")) {
      return res.status(403).json({ error: "Insufficient permissions" });
    }

    next();
  };
}

/**
 * Middleware (after authMiddleware) that loads the caller's current team
 * membership from the database and sets req.teamId / req.role / req.member.
 *
 * Reading from the DB (instead of trusting JWT claims) means role changes and
 * removals take effect immediately. Responds 403 { error: "NO_TEAM" } when the
 * user does not belong to a team.
 */
export async function loadMember(req, res, next) {
  try {
    const member = await User.findById(req.user.userId)
      .select("teamId role isActive isAdmin mustChangePassword firstName lastName email defaultRosterGroup");
    if (!member || !member.isActive) {
      return res.status(401).json({ error: "Account is not active" });
    }
    req.member = member;
    req.role = member.role;
    req.teamId = member.teamId;
    if (!member.teamId) {
      return res.status(403).json({ error: "NO_TEAM" });
    }
    next();
  } catch (e) {
    console.error("loadMember failed:", e);
    res.status(500).json({ error: "Failed to load team membership" });
  }
}

/**
 * Middleware factory restricting a route to the given team roles.
 * Usage: requireRole("head_coach", "assistant")
 */
export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.role || !roles.includes(req.role)) {
      return res.status(403).json({ error: "Insufficient role for this action" });
    }
    next();
  };
}

/** Shorthands for the permission matrix */
export const COACHES = ["head_coach", "assistant"];
export const ALL_ROLES = ["head_coach", "assistant", "viewer"];

/**
 * Middleware to check if user is an admin
 */
export function requireAdmin(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: "Authentication required" });
  }

  if (!req.user.isAdmin) {
    return res.status(403).json({ error: "Admin access required" });
  }

  next();
}
