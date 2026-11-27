// src/pages/ConfigHub.js
import React from "react";
import { useNavigate } from "react-router-dom";
import "./ConfigHub.css";

function ConfigHub() {
  const navigate = useNavigate();

  const configOptions = [
    {
      id: "team",
      title: "Team & Coaches",
      description: "Team details, coach accounts and roles",
      icon: "🏊",
      path: "/home/team",
      color: "#8b5cf6",
    },
    {
      id: "rosters",
      title: "Roster Configuration",
      description: "Manage roster groups, default warmups, and defaults",
      icon: "👥",
      path: "/home/config/rosters",
      color: "#3b82f6",
    },
    {
      id: "seasons",
      title: "Seasons Management",
      description: "Season dates and weekly practice schedules per group",
      icon: "📅",
      path: "/home/config/seasons",
      color: "#10b981",
    },
  ];

  return (
    <div className="config-hub-container">
      <div className="config-hub-header">
        <h1>Configuration</h1>
        <p className="config-hub-subtitle">
          Choose a configuration area to manage
        </p>
      </div>

      <div className="config-cards-grid">
        {configOptions.map((option) => (
          <div
            key={option.id}
            className="config-card"
            onClick={() => navigate(option.path)}
            style={{ "--card-color": option.color }}
          >
            <div className="config-card-icon">{option.icon}</div>
            <h2 className="config-card-title">{option.title}</h2>
            <p className="config-card-description">{option.description}</p>
            <div className="config-card-arrow">→</div>
          </div>
        ))}
      </div>
    </div>
  );
}

export default ConfigHub;
