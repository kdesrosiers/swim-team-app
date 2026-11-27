// src/context/AuthContext.js
// Signed-in user, their team and role. Mirrors the server permission matrix
// so the UI can hide actions a role can't perform (the server still enforces).
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { clearSession } from "../api/client";
import { getMe } from "../api/team";

const AuthContext = createContext(null);

const CAPABILITIES = {
  viewPractices:  ["head_coach", "assistant", "viewer"],
  editPractices:  ["head_coach", "assistant"],
  manageSwimmers: ["head_coach", "assistant"],
  coachTools:     ["head_coach", "assistant"],
  manageTeam:     ["head_coach"], // team info, roster groups, seasons, acronyms, members
};

function readStoredUser() {
  try {
    const str = localStorage.getItem("user");
    return str ? JSON.parse(str) : null;
  } catch {
    return null;
  }
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(readStoredUser);

  /** Store a fresh session from login/register/team creation ({ user, token? }). */
  const setSession = useCallback(({ user: nextUser, token }) => {
    if (token) localStorage.setItem("token", token);
    localStorage.setItem("user", JSON.stringify(nextUser));
    setUser(nextUser);
  }, []);

  /** Re-read the user (role, team, onboarding status) from the server. */
  const refresh = useCallback(async () => {
    const me = await getMe();
    localStorage.setItem("user", JSON.stringify(me));
    setUser(me);
    return me;
  }, []);

  const logout = useCallback(() => {
    clearSession();
    setUser(null);
  }, []);

  // Pick up role/team changes made by a head coach since the last login
  useEffect(() => {
    if (localStorage.getItem("token")) refresh().catch(() => {});
  }, [refresh]);

  const value = useMemo(() => {
    const role = user?.role || null;
    return {
      user,
      team: user?.team || null,
      role,
      setSession,
      refresh,
      logout,
      can: (capability) => !!role && (CAPABILITIES[capability] || []).includes(role),
    };
  }, [user, setSession, refresh, logout]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within an AuthProvider");
  return ctx;
}

/**
 * Where a signed-in user should be sent before using the app, or null if
 * they're ready. Order: forced password change → no team → setup wizard.
 */
export function gateFor(user) {
  if (!user) return "/login";
  if (user.mustChangePassword) return "/change-password";
  if (!user.team) return "/setup";
  if (!user.team.onboardingCompleted) {
    return user.role === "head_coach" ? "/setup" : "/waiting";
  }
  return null;
}
