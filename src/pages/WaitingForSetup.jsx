// src/pages/WaitingForSetup.jsx
// Shown to assistants/viewers whose head coach hasn't finished team setup.
import React, { useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { useAuth, gateFor } from "../context/AuthContext";
import "./Login.css";

export default function WaitingForSetup() {
  const navigate = useNavigate();
  const { user, refresh, logout } = useAuth();
  const [checking, setChecking] = useState(false);

  if (!user) return <Navigate to="/login" replace />;

  const checkAgain = async () => {
    setChecking(true);
    try {
      const me = await refresh();
      navigate(gateFor(me) || "/home");
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="login-page">
      <div className="login-container">
        <div className="login-card">
          <div className="login-header">
            <h1>Almost There</h1>
            <p>
              Your head coach is still setting up <strong>{user.team?.name}</strong> (roster groups and
              practice schedule). You'll have access once setup is finished.
            </p>
          </div>
          <button className="login-btn" onClick={checkAgain} disabled={checking}>
            {checking ? "Checking..." : "Check Again"}
          </button>
          <div className="login-footer">
            <p>
              <Link to="/login" onClick={logout}>Sign out</Link>
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
