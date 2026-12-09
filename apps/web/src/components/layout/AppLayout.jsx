import { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  BellIcon,
  ClockIcon,
  DashboardIcon,
  GitHubIcon,
  RepoIcon,
  SettingsIcon,
  ShieldIcon,
  SparkleIcon,
  TaskListIcon,
} from "../common/Icons.jsx";
import { useAuth } from "../../context/AuthContext.jsx";
import { notificationsApi } from "../../services/api.js";
import { formatRelativeTime } from "../../utils/format.js";

export default function AppLayout() {
  const { user, logout, theme, toggleTheme } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);

  const fetchNotifications = async () => {
    try {
      const data = await notificationsApi.list();
      setNotifications(data.notifications || []);
      setUnreadCount(data.unreadCount || 0);
    } catch {
      // Ignore transient poll errors
    }
  };

  useEffect(() => {
    fetchNotifications();
    const timer = setInterval(fetchNotifications, 15000);
    return () => clearInterval(timer);
  }, [location.pathname]);

  const handleMarkAllRead = async () => {
    await notificationsApi.markAllRead();
    setUnreadCount(0);
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
  };

  const handleLogout = async () => {
    await logout();
    navigate("/login");
  };

  const geminiReady = Boolean(
    user?.gemini?.hasPersonalKey || user?.gemini?.serverKeyConfigured,
  );
  const githubReady = Boolean(user?.githubConnection?.status === "connected");

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div>
          <Link to="/dashboard" className="brand-row">
            <span className="brand-mark">A</span>
            <span>AutoDev</span>
          </Link>

          <div style={{ padding: "0 0.25rem 0.75rem" }}>
            <Link
              to="/workspace"
              className="btn btn-primary"
              style={{ width: "100%" }}
            >
              <SparkleIcon size={14} />
              <span>New AI Task</span>
            </Link>
          </div>

          <nav className="nav-list">
            <NavLink to="/dashboard" className="nav-item">
              <DashboardIcon size={15} />
              <span>Dashboard</span>
            </NavLink>
            <NavLink to="/workspace" className="nav-item">
              <SparkleIcon size={15} />
              <span>AI Workspace</span>
            </NavLink>
            <NavLink to="/tasks" className="nav-item">
              <TaskListIcon size={15} />
              <span>Tasks & Reviews</span>
            </NavLink>
            <NavLink to="/repositories" className="nav-item">
              <RepoIcon size={15} />
              <span>Repositories</span>
            </NavLink>
            <NavLink to="/scheduler" className="nav-item">
              <ClockIcon size={15} />
              <span>Scheduler</span>
            </NavLink>
            <NavLink to="/analytics" className="nav-item">
              <DashboardIcon size={15} />
              <span>Analytics</span>
            </NavLink>
            <NavLink to="/settings" className="nav-item">
              <SettingsIcon size={15} />
              <span>Settings</span>
            </NavLink>
            {user?.role === "admin" && (
              <NavLink to="/admin" className="nav-item">
                <ShieldIcon size={15} />
                <span>Admin</span>
              </NavLink>
            )}
          </nav>
        </div>

        <div className="sidebar-footer">
          <div className="user-mini">
            <div className="row" style={{ minWidth: 0 }}>
              <div className="avatar">
                {user?.avatarUrl ? (
                  <img src={user.avatarUrl} alt={user.name} />
                ) : (
                  (user?.name || "U").slice(0, 1).toUpperCase()
                )}
              </div>
              <div style={{ minWidth: 0 }}>
                <div
                  style={{
                    fontSize: 12.5,
                    fontWeight: 500,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {user?.name}
                </div>
                <div
                  style={{
                    fontSize: 11,
                    color: "var(--text-muted)",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {user?.email}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              className="btn btn-ghost btn-sm"
              title="Sign out"
            >
              Exit
            </button>
          </div>
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div className="row" style={{ gap: "0.5rem" }}>
            <Link
              to="/repositories"
              className={githubReady ? "badge badge-success" : "badge badge-warning"}
            >
              <GitHubIcon size={12} />
              <span>
                {githubReady
                  ? `@${user.githubConnection.username}`
                  : "GitHub not connected"}
              </span>
            </Link>
            <Link
              to="/settings"
              className={geminiReady ? "badge badge-info" : "badge badge-warning"}
            >
              <SparkleIcon size={12} />
              <span>
                {geminiReady ? "Gemini Ready" : "Configure Gemini Key"}
              </span>
            </Link>
          </div>

          <div className="row" style={{ position: "relative" }}>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={toggleTheme}
              title="Switch surface theme"
            >
              {theme === "dark" ? "Light" : "Dark"}
            </button>

            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setNotifOpen((prev) => !prev)}
            >
              <BellIcon size={14} />
              {unreadCount > 0 && (
                <span
                  style={{
                    background: "var(--accent)",
                    color: "#fff",
                    borderRadius: 999,
                    padding: "0 5px",
                    fontSize: 10.5,
                  }}
                >
                  {unreadCount}
                </span>
              )}
            </button>

            {notifOpen && (
              <div
                className="panel"
                style={{
                  position: "absolute",
                  top: "40px",
                  right: 0,
                  width: 340,
                  zIndex: 50,
                }}
              >
                <div className="panel-header">
                  <span style={{ fontWeight: 600, fontSize: 12.5 }}>
                    Notifications
                  </span>
                  {unreadCount > 0 && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={handleMarkAllRead}
                    >
                      Mark all read
                    </button>
                  )}
                </div>
                <div style={{ maxHeight: 320, overflowY: "auto" }}>
                  {notifications.length === 0 ? (
                    <div
                      style={{
                        padding: "1.5rem",
                        textAlign: "center",
                        color: "var(--text-muted)",
                        fontSize: 12.5,
                      }}
                    >
                      No notifications yet
                    </div>
                  ) : (
                    notifications.slice(0, 12).map((n) => (
                      <div
                        key={n.id}
                        onClick={async () => {
                          if (!n.read) {
                            await notificationsApi.markRead(n.id);
                            fetchNotifications();
                          }
                          setNotifOpen(false);
                          if (n.link) navigate(n.link);
                        }}
                        style={{
                          padding: "0.7rem 1rem",
                          borderBottom: "1px solid var(--border)",
                          cursor: "pointer",
                          background: n.read
                            ? "transparent"
                            : "var(--accent-soft)",
                        }}
                      >
                        <div className="row-between">
                          <span style={{ fontWeight: 500, fontSize: 12.5 }}>
                            {n.title}
                          </span>
                          <span
                            style={{ fontSize: 11, color: "var(--text-muted)" }}
                          >
                            {formatRelativeTime(n.createdAt)}
                          </span>
                        </div>
                        <p
                          style={{
                            fontSize: 12,
                            color: "var(--text-secondary)",
                            marginTop: 2,
                          }}
                        >
                          {n.message}
                        </p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        </header>

        <main className="page-container">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
