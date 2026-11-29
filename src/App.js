import React, { Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import { ThemeProvider } from './context/ThemeContext';
import { AuthProvider, useAuth, gateFor } from './context/AuthContext';
import Layout from './components/Layout';
import Home from './pages/Home';
import PracticeBuilder from './pages/PracticeBuilder';
import PracticeLibrary from './pages/PracticeLibrary';
import ConfigHub from './pages/ConfigHub';
import ConfigMaintenance from './pages/ConfigMaintenance';
import SeasonsMaintenance from './pages/SeasonsMaintenance';
import FeedbackManagement from './pages/FeedbackManagement';
import SwimmersPage from './pages/SwimmersPage';
import UserSettings from './pages/UserSettings';
import CoachesTools from './pages/CoachesTools';
import TimeStandards from './pages/TimeStandards';
import PaceCalculator from './pages/PaceCalculator';
import Stopwatch from './pages/Stopwatch';
import TeamSettings from './pages/TeamSettings';
import TeamSetup from './pages/TeamSetup';
import ChangePassword from './pages/ChangePassword';
import WaitingForSetup from './pages/WaitingForSetup';
import Login from './pages/Login';
import Register from './pages/Register';
import './App.css';

// Protected route wrapper: signed in, past any setup gate, and (optionally)
// holding a capability from the role permission matrix.
function ProtectedRoute({ element, capability }) {
  const { user, can } = useAuth();
  const gate = gateFor(user);
  if (gate) return <Navigate to={gate} replace />;
  if (capability && !can(capability)) return <Navigate to="/home" replace />;
  return element;
}

function HomeRedirect() {
  const { user } = useAuth();
  return <Navigate to={user ? (gateFor(user) || '/home') : '/login'} replace />;
}

function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <BrowserRouter>
          <Toaster
            position="top-right"
            toastOptions={{
              duration: 4000,
              style: {
                background: '#363636',
                color: '#fff',
              },
              success: {
                duration: 3000,
                iconTheme: {
                  primary: '#4ade80',
                  secondary: '#fff',
                },
              },
              error: {
                duration: 5000,
                iconTheme: {
                  primary: '#ef4444',
                  secondary: '#fff',
                },
              },
            }}
          />
          <Suspense fallback={<div style={{padding: 20}}>Loading…</div>}>
            <Routes>
              {/* Default route - signed-in users go home, others to login */}
              <Route path="/" element={<HomeRedirect />} />

              {/* Public routes (no layout) */}
              <Route path="/login" element={<Login />} />
              <Route path="/register" element={<Register />} />

              {/* Onboarding / account gates (no layout; each page guards itself) */}
              <Route path="/setup" element={<TeamSetup />} />
              <Route path="/change-password" element={<ChangePassword />} />
              <Route path="/waiting" element={<WaitingForSetup />} />

              {/* Protected routes (with layout) */}
              <Route path="/home" element={<ProtectedRoute element={<Layout />} />}>
                <Route index element={<Home />} />
                <Route path="builder" element={<ProtectedRoute capability="editPractices" element={<PracticeBuilder />} />} />
                <Route path="practices" element={<PracticeLibrary />} />
                <Route path="swimmers" element={<ProtectedRoute capability="manageSwimmers" element={<SwimmersPage />} />} />
                <Route path="feedback" element={<FeedbackManagement />} />
                <Route path="config" element={<ProtectedRoute capability="manageTeam" element={<ConfigHub />} />} />
                <Route path="config/rosters" element={<ProtectedRoute capability="manageTeam" element={<ConfigMaintenance />} />} />
                <Route path="config/seasons" element={<ProtectedRoute capability="manageTeam" element={<SeasonsMaintenance />} />} />
                <Route path="team" element={<ProtectedRoute capability="manageTeam" element={<TeamSettings />} />} />
                <Route path="settings" element={<UserSettings />} />
                <Route path="coaches" element={<ProtectedRoute capability="coachTools" element={<CoachesTools />} />} />
                <Route path="coaches/time-standards" element={<ProtectedRoute capability="coachTools" element={<TimeStandards />} />} />
                <Route path="coaches/pace-calculator" element={<ProtectedRoute capability="coachTools" element={<PaceCalculator />} />} />
                <Route path="coaches/stopwatch" element={<ProtectedRoute capability="coachTools" element={<Stopwatch />} />} />
              </Route>

              {/* Catch-all */}
              <Route path="*" element={<HomeRedirect />} />
            </Routes>
          </Suspense>
        </BrowserRouter>
      </AuthProvider>
    </ThemeProvider>
  );
}

export default App;
