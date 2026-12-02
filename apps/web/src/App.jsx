// apps/web/src/App.jsx
import { BrowserRouter, Routes, Route, Navigate, useLocation } from "react-router-dom";
import { useEffect, useState } from "react";
import { api } from "./apiClient";
import { getActiveLocationId, setActiveLocationId } from "./session";
import { locationFirstUi } from "./lib/locationFirst";
import Login from "./pages/Login";
import Dashboard from "./pages/Dashboard";
import Posts from "./pages/Posts";
import NewPost from "./pages/NewPost";
import Reviews from "./pages/Reviews";
import Recurrence from "./pages/Recurrence";
import "./index.css";
import Integrations from "./pages/Integrations";
import GoogleConnected from "./pages/GoogleConnected";
import Locations from "./pages/Locations";
import OrganizationMembers from "./pages/OrganizationMembers";
import ReportHistory from "./pages/ReportHistory";
import { useAuth } from "./context/useAuth";

export default function App() {
  const { authLoading, beginLogin, isAuthenticated: authed, login, logout } = useAuth();

  if (authLoading) {
    return <div className="min-h-screen flex items-center justify-center">Loading…</div>;
  }

  return (
    <BrowserRouter>
      <LocationScopeGate authed={authed}>
      <Routes>
        <Route path="/posts" element={authed ? <Posts onLogout={logout} /> : <Navigate to="/login" />} />
        <Route path="/posts/new" element={authed ? <NewPost onLogout={logout} /> : <Navigate to="/login" />} />
        <Route path="/reviews" element={authed ? <Reviews onLogout={logout} /> : <Navigate to="/login" />} />
        <Route path="/recurrence" element={authed ? <Recurrence onLogout={logout} /> : <Navigate to="/login" />} />
        <Route path="/integrations" element={authed ? <Integrations onLogout={logout} /> : <Navigate to="/login" />} />
        <Route path="/locations" element={authed ? (locationFirstUi ? <Navigate to="/integrations" replace /> : <Locations onLogout={logout} />) : <Navigate to="/login" />} />
        <Route path="/organization-members" element={authed ? (locationFirstUi ? <Navigate to="/integrations" replace /> : <OrganizationMembers onLogout={logout} />) : <Navigate to="/login" />} />
        <Route path="/reports/history" element={authed ? <ReportHistory onLogout={logout} /> : <Navigate to="/login" />} />

        <Route path="/integrations/google/connected" element={<GoogleConnected />} />
        <Route
          path="/login"
          element={
            authed ? (
              <Navigate to="/" />
            ) : (
              <Login onLoginStart={beginLogin} onAuthed={login} />
            )
          }
        />
        <Route path="/" element={authed ? <Dashboard onLogout={logout} /> : <Navigate to="/login" />} />
        <Route path="*" element={<Navigate to={authed ? "/" : "/login"} />} />
      </Routes>
      </LocationScopeGate>
    </BrowserRouter>
  );
}

function LocationScopeGate({ authed, children }) {
  const { pathname } = useLocation();
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState(null);
  const [error, setError] = useState("");
  const needsScope = locationFirstUi && authed && !pathname.startsWith("/integrations");

  useEffect(() => {
    const refresh = () => setRevision((value) => value + 1);
    if (locationFirstUi) window.addEventListener("pm:location-scope-changed", refresh);
    return () => window.removeEventListener("pm:location-scope-changed", refresh);
  }, []);

  useEffect(() => {
    if (!needsScope) return;
    const controller = new AbortController();
    api("/locations?scope=selected", { signal: controller.signal }).then(({ data }) => {
      if (controller.signal.aborted) return;
      if (data.scope !== "selected") throw new Error("Selected-account locations require the updated API.");
      const saved = getActiveLocationId();
      const locationId = data.locations.some(({ id }) => id === saved) ? saved : "";
      setActiveLocationId(locationId);
      setState({ revision, locationId });
      setError("");
    }).catch((failure) => {
      if (!controller.signal.aborted) setError(failure.message || "Unable to load selected account locations.");
    });
    return () => controller.abort();
  }, [needsScope, revision]);

  if (needsScope && state?.revision !== revision) return <p role="status">{error || "Loading selected account locations…"}</p>;
  if (!needsScope) return children;
  return <div key={revision}>{children}</div>;
}
