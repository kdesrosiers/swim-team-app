import React from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useTheme } from '../context/ThemeContext';
import { useAuth } from '../context/AuthContext';
import ThemeSettings from './ThemeSettings';
import FeedbackButton from './FeedbackButton';
import './Layout.css';

export default function Layout() {
  const { setIsSettingsOpen } = useTheme();
  const { user, team, can, logout } = useAuth();
  const navigate = useNavigate();
  const isAdmin = !!user?.isAdmin;

  const handleLogout = () => {
    logout();
    navigate("/login");
  };

  const linkClass = ({ isActive }) => isActive ? 'nav-link active' : 'nav-link';

  return (
    <div>
      <header className="site-header">
        <div className="brand">
          Swim Team App
          {team && (
            <span className="brand-team" title={team.name}>
              {team.abbreviation || team.name}
            </span>
          )}
        </div>
        <nav className="nav">
          <NavLink to="/home" end className={linkClass}>
            Home
          </NavLink>
          {can('editPractices') && (
            <NavLink to="/home/builder" className={linkClass}>
              Practice Builder
            </NavLink>
          )}
          <NavLink to="/home/practices" className={linkClass}>
            Practice Library
          </NavLink>
          {/* Swimmers is still admin-gated while the feature is in progress */}
          {isAdmin && can('manageSwimmers') && (
            <NavLink to="/home/swimmers" className={linkClass}>
              Swimmers
            </NavLink>
          )}
          {isAdmin && (
            <NavLink to="/home/feedback" className={linkClass}>
              Feedback
            </NavLink>
          )}
          {can('coachTools') && (
            <NavLink to="/home/coaches" className={linkClass}>
              Coaches Tools
            </NavLink>
          )}
          {can('manageTeam') && (
            <NavLink to="/home/config" className={linkClass}>
              Configuration
            </NavLink>
          )}
          <NavLink
            to="/home/settings"
            className={linkClass}
            title="User Settings"
          >
            ⚙️ Settings
          </NavLink>
          <button
            className="settings-btn"
            onClick={() => setIsSettingsOpen(true)}
            title="Theme Settings"
          >
            🎨
          </button>
          <button
            className="logout-btn"
            onClick={handleLogout}
            title="Sign Out"
          >
            Sign Out
          </button>
        </nav>
      </header>

      <main className="site-main">
        <Outlet />
      </main>

      <ThemeSettings />
      <FeedbackButton />
    </div>
  );
}
