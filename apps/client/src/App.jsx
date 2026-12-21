import {
  BrowserRouter,
  Navigate,
  Outlet,
  Route,
  Routes,
  useLocation,
} from "react-router-dom";

import PrivateLayout from "./layout/PrivateLayout";

import SignIn from "./pages/authentication/SignIn";
import SignUp from "./pages/authentication/SignUp";
import ResetPassword from "./pages/authentication/ResetPassword";
import ForgotPassword from "./pages/authentication/ForgotPassword";

import Dashboard from "./pages/private/Dashboard";
import Integrations from "./pages/private/Integrations";
import Posts from "./pages/private/Posts";
import Reviews from "./pages/private/Reviews";
import Reports from "./pages/private/Reports";
import AIProfile from "./pages/private/AIProfile";
import RecurranceLab from "./pages/private/RecurranceLab";
import PostFormPage from "./pages/private/PostFormPage";
import UserProfile from "./pages/private/UserProfile";
import ChangePassword from "./pages/private/ChangePassword";

import HomePage from "./pages/global/HomePage";
import GuestLayout from "./layout/GuestLayout";
import PrivacyPolicy from "./pages/global/PrivacyPolicy";
import TermsofService from "./pages/global/TermsofService";
import UserDataDeletion from "./pages/global/UserDataDeletion";

import { useAuth } from "./context/auth/useAuth";

const GuestWrapper = () => {
  const { isAuthenticated, authLoading } = useAuth();

  if (authLoading) return null;

  return isAuthenticated ? <Navigate to="/dashboard" replace /> : <Outlet />;
};

const PrivateWrapper = () => {
  const { isAuthenticated, authLoading } = useAuth();

  if (authLoading) return null;

  return isAuthenticated ? <Outlet /> : <Navigate to="/" replace />;
};

function AppFont() {
  const { pathname } = useLocation();
  if (/^\/reset-password\/*$/i.test(pathname)) return null;
  return <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Poppins:wght@300;400;500;600;700&display=swap" />;
}

const App = () => {
  return (
    <BrowserRouter>
      <AppFont />
      <Routes>
        <Route element={<GuestLayout />}>
          <Route path="/" element={<HomePage />} />
          <Route path="/privacy-policy" element={<PrivacyPolicy />} />
          <Route path="/terms-of-service" element={<TermsofService />} />
          <Route path="/user-data" element={<UserDataDeletion />} />
        </Route>

        <Route element={<GuestWrapper />}>
          <Route path="/signin" element={<SignIn />} />
          <Route path="/signup" element={<SignUp />} />
        </Route>
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/reset-password" element={<ResetPassword />} />

        <Route element={<PrivateWrapper />}>
          <Route element={<PrivateLayout />}>
            <Route path="/dashboard" element={<Dashboard />} />
            <Route path="/integrations" element={<Integrations />} />
            <Route
              path="/integrations/google/connected"
              element={<Integrations />}
            />
            <Route path="/posts">
              <Route index element={<Posts />} />
              <Route path="add" element={<PostFormPage />} />
              <Route path=":postId/edit" element={<PostFormPage />} />
            </Route>
            <Route path="/reviews" element={<Reviews />} />
            <Route path="/reports" element={<Reports />} />
            <Route path="/ai-profile" element={<AIProfile />} />
            <Route path="/account/profile" element={<UserProfile />} />
            <Route path="/account/security" element={<ChangePassword />} />
            <Route path="/recurrence" element={<RecurranceLab />} />
          </Route>
        </Route>

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
};

export default App;
