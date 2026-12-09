import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import AppLayout from "./components/layout/AppLayout.jsx";
import { AuthProvider, ToastProvider, useAuth } from "./context/AuthContext.jsx";
import AdminPage from "./pages/AdminPage.jsx";
import AnalyticsPage from "./pages/AnalyticsPage.jsx";
import AuthPage from "./pages/AuthPage.jsx";
import DashboardPage from "./pages/DashboardPage.jsx";
import LandingPage from "./pages/LandingPage.jsx";
import RepositoriesPage from "./pages/RepositoriesPage.jsx";
import SchedulerPage from "./pages/SchedulerPage.jsx";
import SettingsPage from "./pages/SettingsPage.jsx";
import TaskDetailsPage from "./pages/TaskDetailsPage.jsx";
import TasksListPage from "./pages/TasksListPage.jsx";
import TaskWorkspacePage from "./pages/TaskWorkspacePage.jsx";

function ProtectedRoute({ children }) {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="auth-page">
        <div className="panel panel-body" style={{ fontSize: 13, color: "var(--text-secondary)" }}>
          Loading workspace...
        </div>
      </div>
    );
  }
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  return children;
}

export default function App() {
  return (
    <ToastProvider>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<LandingPage />} />
            <Route path="/login" element={<AuthPage mode="login" />} />
            <Route path="/register" element={<AuthPage mode="register" />} />
            <Route path="/forgot-password" element={<AuthPage mode="forgot" />} />
            <Route path="/reset-password" element={<AuthPage mode="reset" />} />
            <Route path="/auth/callback" element={<AuthPage mode="callback" />} />

            <Route
              element={
                <ProtectedRoute>
                  <AppLayout />
                </ProtectedRoute>
              }
            >
              <Route path="/dashboard" element={<DashboardPage />} />
              <Route path="/workspace" element={<TaskWorkspacePage />} />
              <Route path="/tasks" element={<TasksListPage />} />
              <Route path="/tasks/:id" element={<TaskDetailsPage />} />
              <Route path="/repositories" element={<RepositoriesPage />} />
              <Route path="/scheduler" element={<SchedulerPage />} />
              <Route path="/analytics" element={<AnalyticsPage />} />
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="/admin" element={<AdminPage />} />
            </Route>

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </ToastProvider>
  );
}
