// src/api/team.js
import { get, post, put, del } from "./client";

// ========== CURRENT USER ==========

export const getMe = () => get("/api/auth/me");
export const changePassword = (currentPassword, newPassword) =>
  post("/api/auth/change-password", { currentPassword, newPassword });
export const updateMe = (updates) => put("/api/users/me", updates);

// ========== TEAM ==========

export const getTeam = () => get("/api/team");
/** { name?, abbreviation?, settings?: { defaultPool?, defaultRosterGroup? }, onboarding?: { step?, completed? } } */
export const updateTeam = (updates) => put("/api/team", updates);
/** Create a team for a signed-in user with no team. Returns { user, token }. */
export const createTeam = (name, abbreviation) => post("/api/teams", { name, abbreviation });

// ========== MEMBERS (head coach) ==========

export const listMembers = () => get("/api/team/members");
/** Returns { member, tempPassword } — the temp password is only shown once. */
export const addMember = (data) => post("/api/team/members", data);
export const updateMemberRole = (id, role) => put(`/api/team/members/${id}`, { role });
export const resetMemberPassword = (id) => post(`/api/team/members/${id}/reset-password`, {});
export const removeMember = (id) => del(`/api/team/members/${id}`);

// ========== LOCATIONS ==========

export const listLocations = () => get("/api/locations");
export const createLocation = (data) => post("/api/locations", data);
export const updateLocation = (id, data) => put(`/api/locations/${id}`, data);

export const ROLE_LABELS = {
  head_coach: "Head Coach",
  assistant: "Assistant Coach",
  viewer: "Viewer",
};
