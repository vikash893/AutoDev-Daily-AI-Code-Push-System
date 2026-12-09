import { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Activity,
  BarChart3,
  Bell,
  CheckCheck,
  CheckCircle2,
  Code2,
  ExternalLink,
  FolderGit2,
  GitBranch,
  LayoutDashboard,
  LogOut,
  Menu,
  Plus,
  Search,
  Settings,
  X,
} from "lucide-react";
import toast from "react-hot-toast";
import RunLogDrawer from "./components/logs/RunLogDrawer.jsx";
import { useAuth } from "./context/AuthContext.jsx";
import AnalyticsPage from "./pages/AnalyticsPage.jsx";
import AuthPage from "./pages/AuthPage.jsx";
import LandingPage from "./pages/LandingPage.jsx";
import OverviewPage from "./pages/OverviewPage.jsx";
import ProjectsPage, { CreateProjectModal } from "./pages/ProjectsPage.jsx";
import RunsPage from "./pages/RunsPage.jsx";
import SettingsPage from "./pages/SettingsPage.jsx";
import TasksPage from "./pages/TasksPage.jsx";
import {
  getApiErrorMessage,
  notificationsApi,
  projectsApi,
  runsApi,
  tasksApi,
} from "./services/api.js";

const NAVIGATION = [
  { label: "Overview", icon: LayoutDashboard },
  { label: "Projects", icon: FolderGit2 },
  { label: "Tasks", icon: CheckCircle2 },
  { label: "Runs", icon: Activity },
  { label: "Analytics", icon: BarChart3 },
  { label: "Settings", icon: Settings },
];

export default function App() {
  const { user, loading: authLoading, logout } = useAuth();
  const [unauthView, setUnauthView] = useState("landing");
  const [activePage, setActivePage] = useState("Overview");
  const [mobileOpen, setMobileOpen] = useState(false);
  const [projectModalOpen, setProjectModalOpen] = useState(false);
  const [search, setSearch] = useState("");

  const [projects, setProjects] = useState([]);
  const [runs, setRuns] = useState([]);
  const [tasksCount, setTasksCount] = useState(0);
  const [dataLoading, setDataLoading] = useState(false);
  const [selectedProjectId, setSelectedProjectId] = useState("");
  const [activeRunId, setActiveRunId] = useState(null);
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [notifOpen, setNotifOpen] = useState(false);

  const loadNotifications = useCallback(async () => {
    if (!user) return;
    try {
      const data = await notificationsApi.list();
      setNotifications(data.notifications || []);
      setUnreadCount(data.unreadCount || 0);
    } catch {
      // Ignore transient notification fetch failures
    }
  }, [user]);

  const loadWorkspaceData = useCallback(async () => {
    if (!user) return;
    setDataLoading(true);
    try {
      const [projRes, runRes] = await Promise.all([projectsApi.list(), runsApi.listAll()]);
      const projectList = projRes.projects || [];
      setProjects(projectList);
      setRuns(runRes.runs || []);
      await loadNotifications();

      if (projectList.length > 0) {
        setSelectedProjectId((prev) =>
          prev && projectList.some((p) => p.id === prev) ? prev : projectList[0].id,
        );
        const taskCounts = await Promise.all(
          projectList.slice(0, 10).map((p) =>
            tasksApi
              .list(p.id)
              .then((d) => (d.tasks || []).length)
              .catch(() => 0),
          ),
        );
        setTasksCount(taskCounts.reduce((a, b) => a + b, 0));
      } else {
        setSelectedProjectId("");
        setTasksCount(0);
      }
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Failed to load workspace data"));
    } finally {
      setDataLoading(false);
    }
  }, [user, loadNotifications]);

  useEffect(() => {
    if (user) {
      loadWorkspaceData();
    }
  }, [user, loadWorkspaceData]);

  async function handleMarkAllRead() {
    try {
      await notificationsApi.markAllRead();
      setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
      setUnreadCount(0);
    } catch {
      // Ignore
    }
  }

  async function handleNotificationClick(item) {
    if (!item.read) {
      notificationsApi.markRead(item.id || item._id).catch(() => {});
      setNotifications((prev) =>
        prev.map((n) => ((n.id || n._id) === (item.id || item._id) ? { ...n, read: true } : n)),
      );
      setUnreadCount((c) => Math.max(0, c - 1));
    }
    if (item.runId) {
      setActiveRunId(item.runId);
      setNotifOpen(false);
    }
  }

  if (authLoading) {
    return (
      <div className="auth-shell">
        <div className="muted-text">Restoring workspace session...</div>
      </div>
    );
  }

  if (!user) {
    if (unauthView === "landing") {
      return (
        <LandingPage
          onGetStarted={() => setUnauthView("auth")}
          onSignIn={() => setUnauthView("auth")}
        />
      );
    }
    return (
      <div>
        <button className="back-landing-btn" onClick={() => setUnauthView("landing")}>
          &larr; Back to Overview
        </button>
        <AuthPage />
      </div>
    );
  }

  const initials = (user.name || user.email || "AD")
    .split(/\s+/)
    .map((p) => p[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);

  function openProjectTasks(projectId) {
    setSelectedProjectId(projectId);
    setActivePage("Tasks");
  }

  return (
    <div className="app-shell">
      {mobileOpen && <div className="sidebar-overlay" onClick={() => setMobileOpen(false)} />}

      <aside className={`sidebar ${mobileOpen ? "sidebar-open" : ""}`}>
        <div className="brand">
          <div className="brand-icon">
            <Code2 size={21} />
          </div>
          <div>
            <h2>AutoDev</h2>
            <span>AI DEVELOPMENT PLATFORM</span>
          </div>
          <button
            className="icon-button mobile-close"
            onClick={() => setMobileOpen(false)}
            aria-label="Close menu"
          >
            <X size={19} />
          </button>
        </div>

        <div className="nav-section">
          <span className="nav-heading">WORKSPACE</span>
          {NAVIGATION.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.label}
                className={`nav-item ${activePage === item.label ? "active" : ""}`}
                onClick={() => {
                  setActivePage(item.label);
                  setMobileOpen(false);
                }}
              >
                <Icon size={17} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        <div className="sidebar-bottom">
          <button
            className="github-card"
            onClick={() => {
              setActivePage("Settings");
              setMobileOpen(false);
            }}
          >
            <GitBranch size={18} />
            <div>
              <strong>GitHub</strong>
              <small>{user.githubConnected ? "Token connected" : "Connect your PAT"}</small>
            </div>
          </button>

          <div className="profile-card">
            <div className="profile-avatar">{initials}</div>
            <div className="profile-info">
              <strong>{user.name}</strong>
              <span>{user.role}</span>
            </div>
            <button className="icon-button" onClick={logout} title="Sign out" aria-label="Sign out">
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <div className="topbar-left">
            <button
              className="icon-button mobile-menu"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation"
            >
              <Menu size={21} />
            </button>
            <div className="topbar-search">
              <Search size={17} />
              <input
                placeholder="Search projects or runs..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          </div>

          <div className="topbar-actions">
            <div className="notif-wrapper">
              <button
                className="icon-button notif-btn"
                onClick={() => setNotifOpen((o) => !o)}
                aria-label="Notifications"
                title="Notifications"
              >
                <Bell size={17} />
                {unreadCount > 0 && <span className="notif-badge">{unreadCount}</span>}
              </button>
              {notifOpen && (
                <div className="notif-dropdown panel">
                  <div className="notif-head">
                    <strong>Notifications</strong>
                    {unreadCount > 0 && (
                      <button className="link-btn" onClick={handleMarkAllRead}>
                        <CheckCheck size={13} /> Mark all read
                      </button>
                    )}
                  </div>
                  {notifications.length === 0 ? (
                    <p className="muted-text" style={{ padding: "12px 0", fontSize: 11 }}>
                      No recent notifications.
                    </p>
                  ) : (
                    <div className="notif-list">
                      {notifications.slice(0, 12).map((n) => (
                        <div
                          key={n.id || n._id}
                          className={`notif-item ${n.read ? "read" : "unread"}`}
                          onClick={() => handleNotificationClick(n)}
                        >
                          <strong>{n.title}</strong>
                          <p>{n.message}</p>
                          {n.prUrl && (
                            <a
                              href={n.prUrl}
                              target="_blank"
                              rel="noreferrer"
                              onClick={(e) => e.stopPropagation()}
                            >
                              View PR <ExternalLink size={11} />
                            </a>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
            <span className="topbar-date">{activePage}</span>
            <div className="topbar-user">{initials}</div>
          </div>
        </header>

        <div className="page-content">
          <AnimatePresence mode="wait">
            <motion.div
              key={activePage}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.15 }}
            >
              {activePage === "Overview" && (
                <OverviewPage
                  projects={projects}
                  runs={runs}
                  tasksCount={tasksCount}
                  loading={dataLoading}
                  onNavigate={setActivePage}
                  onOpenNewProject={() => setProjectModalOpen(true)}
                  onSelectRun={(id) => setActiveRunId(id)}
                  onSelectProjectTasks={openProjectTasks}
                />
              )}

              {activePage === "Projects" && (
                <ProjectsPage
                  projects={projects}
                  search={search}
                  onRefresh={loadWorkspaceData}
                  onOpenNewProject={() => setProjectModalOpen(true)}
                  onOpenTasks={openProjectTasks}
                />
              )}

              {activePage === "Tasks" && (
                <TasksPage
                  projects={projects}
                  selectedProjectId={selectedProjectId}
                  onSelectProject={setSelectedProjectId}
                  onOpenRun={(id) => setActiveRunId(id)}
                  onRefreshRuns={loadWorkspaceData}
                />
              )}

              {activePage === "Runs" && (
                <RunsPage
                  runs={runs}
                  search={search}
                  onRefresh={loadWorkspaceData}
                  onSelectRun={(id) => setActiveRunId(id)}
                />
              )}

              {activePage === "Analytics" && <AnalyticsPage projects={projects} runs={runs} />}

              {activePage === "Settings" && <SettingsPage />}
            </motion.div>
          </AnimatePresence>
        </div>

        <button className="floating-create" onClick={() => setProjectModalOpen(true)}>
          <Plus size={18} /> New Project
        </button>
      </main>

      <CreateProjectModal
        open={projectModalOpen}
        onClose={() => setProjectModalOpen(false)}
        onCreated={() => loadWorkspaceData()}
      />

      <RunLogDrawer
        runId={activeRunId}
        onClose={() => setActiveRunId(null)}
        onRunUpdated={() => loadWorkspaceData()}
      />
    </div>
  );
}
