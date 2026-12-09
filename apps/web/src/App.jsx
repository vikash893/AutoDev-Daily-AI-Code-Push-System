
import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  Bell,
  Bot,
  CheckCircle2,
  ChevronDown,
  CircleHelp,
  Clock3,
  Code2,
  Command,
  CreditCard,
  FolderGit2,
  GitBranch,
  GitPullRequest,
  LayoutDashboard,
  Menu,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Terminal,
  Users,
  X,
  Zap,
  AlertCircle,
  MoreHorizontal,
} from "lucide-react";

const navigation = [
  { label: "Overview", icon: LayoutDashboard },
  { label: "Projects", icon: FolderGit2 },
  { label: "Tasks", icon: CheckCircle2 },
  { label: "Runs", icon: Activity },
  { label: "Analytics", icon: CreditCard },
];

const activities = [
  {
    icon: CheckCircle2,
    color: "green",
    title: "Task completed successfully",
    detail: "Authentication API · autodev-web",
    time: "2 minutes ago",
  },
  {
    icon: GitPullRequest,
    color: "purple",
    title: "Pull request created",
    detail: "PR #128 · feature/user-auth",
    time: "18 minutes ago",
  },
  {
    icon: AlertCircle,
    color: "red",
    title: "Execution failed",
    detail: "Payment integration · ecommerce-api",
    time: "42 minutes ago",
  },
  {
    icon: Sparkles,
    color: "blue",
    title: "AI generated 8 new tasks",
    detail: "Mobile application · autodev-mobile",
    time: "1 hour ago",
  },
];

const runs = [
  {
    id: "#RUN-2841",
    task: "Implement user authentication",
    project: "autodev-web",
    status: "Success",
    duration: "2m 34s",
    cost: "$0.042",
  },
  {
    id: "#RUN-2840",
    task: "Create payment integration",
    project: "ecommerce-api",
    status: "Failed",
    duration: "1m 12s",
    cost: "$0.018",
  },
  {
    id: "#RUN-2839",
    task: "Update dashboard components",
    project: "autodev-web",
    status: "Success",
    duration: "3m 48s",
    cost: "$0.056",
  },
  {
    id: "#RUN-2838",
    task: "Fix responsive navigation",
    project: "portfolio-app",
    status: "Running",
    duration: "0m 48s",
    cost: "$0.012",
  },
];

const stats = [
  {
    title: "Total Projects",
    value: "12",
    change: "+2 this month",
    icon: FolderGit2,
    color: "purple",
    trend: "up",
  },
  {
    title: "Total Tasks",
    value: "248",
    change: "+18 this week",
    icon: CheckCircle2,
    color: "blue",
    trend: "up",
  },
  {
    title: "Successful Runs",
    value: "186",
    change: "+12.5%",
    icon: Zap,
    color: "green",
    trend: "up",
  },
  {
    title: "Failed Runs",
    value: "14",
    change: "-4.2%",
    icon: AlertCircle,
    color: "red",
    trend: "down",
  },
];

const chartData = [
  { day: "Mon", value: 42 },
  { day: "Tue", value: 68 },
  { day: "Wed", value: 52 },
  { day: "Thu", value: 88 },
  { day: "Fri", value: 62 },
  { day: "Sat", value: 76 },
  { day: "Sun", value: 95 },
];

function Sidebar({ active, setActive, mobileOpen, setMobileOpen }) {
  return (
    <>
      {mobileOpen && (
        <div
          className="sidebar-overlay"
          onClick={() => setMobileOpen(false)}
        />
      )}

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

        <div className="workspace-switch">
          <div className="workspace-avatar">V</div>
          <div className="workspace-info">
            <strong>My Workspace</strong>
            <span>Free Plan</span>
          </div>
          <ChevronDown size={16} />
        </div>

        <div className="nav-section">
          <span className="nav-heading">WORKSPACE</span>
          {navigation.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.label}
                className={`nav-item ${
                  active === item.label ? "active" : ""
                }`}
                onClick={() => {
                  setActive(item.label);
                  setMobileOpen(false);
                }}
              >
                <Icon size={18} />
                <span>{item.label}</span>
                {item.label === "Tasks" && (
                  <span className="nav-count">8</span>
                )}
              </button>
            );
          })}
        </div>

        <div className="nav-section">
          <span className="nav-heading">CONFIGURATION</span>
          <button
            className={`nav-item ${active === "GitHub" ? "active" : ""}`}
            onClick={() => setActive("GitHub")}
          >
            <GitBranch size={18} />
            <span>GitHub Integration</span>
          </button>
          <button
            className={`nav-item ${active === "Settings" ? "active" : ""}`}
            onClick={() => setActive("Settings")}
          >
            <Settings size={18} />
            <span>Settings</span>
          </button>
        </div>

        <div className="sidebar-bottom">
          <div className="usage-card">
            <div className="usage-heading">
              <Zap size={16} />
              <strong>AI Usage</strong>
            </div>
            <div className="usage-numbers">
              <strong>$12.40</strong>
              <span>/ $50.00</span>
            </div>
            <div className="usage-track">
              <div className="usage-progress" />
            </div>
            <p>24.8% of monthly budget used</p>
          </div>

          <button className="nav-item">
            <CircleHelp size={18} />
            <span>Help & Support</span>
          </button>

          <div className="profile">
            <div className="profile-avatar">VK</div>
            <div className="profile-info">
              <strong>Workspace Owner</strong>
              <span>owner@autodev.ai</span>
            </div>
            <MoreHorizontal size={19} />
          </div>
        </div>
      </aside>
    </>
  );
}

function StatCard({ stat, index }) {
  const Icon = stat.icon;

  return (
    <motion.div
      className="stat-card"
      initial={{ opacity: 0, y: 15 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: index * 0.08 }}
    >
      <div className="stat-top">
        <div className={`stat-icon ${stat.color}`}>
          <Icon size={19} />
        </div>
        <span className={`trend ${stat.trend}`}>
          {stat.trend === "up" ? (
            <ArrowUpRight size={14} />
          ) : (
            <ArrowDownRight size={14} />
          )}
          {stat.change}
        </span>
      </div>
      <p>{stat.title}</p>
      <h2>{stat.value}</h2>
    </motion.div>
  );
}

function CreateProjectModal({ close }) {
  const [projectName, setProjectName] = useState("");
  const [repository, setRepository] = useState("");

  function handleSubmit(e) {
    e.preventDefault();
    alert(
      `Project "${projectName}" submitted. Connect the backend to save it.`,
    );
    close();
  }

  return (
    <div className="modal-backdrop" onMouseDown={close}>
      <motion.div
        className="modal"
        initial={{ opacity: 0, scale: 0.95, y: 15 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div>
            <span className="modal-icon"><FolderGit2 size={20} /></span>
            <h2>Create new project</h2>
            <p>Set up a project for your AI development workflow.</p>
          </div>
          <button className="icon-button" onClick={close}>
            <X size={19} />
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <label>Project name</label>
          <input
            required
            placeholder="e.g. My Awesome App"
            value={projectName}
            onChange={(e) => setProjectName(e.target.value)}
          />

          <label>GitHub repository URL</label>
          <input
            required
            type="url"
            placeholder="https://github.com/username/repository"
            value={repository}
            onChange={(e) => setRepository(e.target.value)}
          />

          <div className="modal-actions">
            <button type="button" className="secondary-button" onClick={close}>
              Cancel
            </button>
            <button type="submit" className="primary-button">
              <Plus size={16} /> Create project
            </button>
          </div>
        </form>
      </motion.div>
    </div>
  );
}

function Dashboard() {
  return (
    <>
      <div className="page-heading">
        <div>
          <div className="breadcrumb">WORKSPACE / OVERVIEW</div>
          <h1>Dashboard</h1>
          <p>Here's what's happening with your AI development workspace.</p>
        </div>
        <div className="live-indicator">
          <span /> System operational
        </div>
      </div>

      <div className="stats-grid">
        {stats.map((stat, index) => (
          <StatCard key={stat.title} stat={stat} index={index} />
        ))}
      </div>

      <div className="cost-card">
        <div className="cost-icon"><CreditCard size={20} /></div>
        <div className="cost-content">
          <span>Total AI Cost</span>
          <strong>$12.40</strong>
        </div>
        <div className="cost-note">
          <span>Current billing period</span>
          <strong>24.8% of $50 budget</strong>
        </div>
        <div className="cost-progress">
          <div />
        </div>
      </div>

      <div className="dashboard-grid">
        <section className="panel chart-panel">
          <div className="panel-header">
            <div>
              <h3>Execution Overview</h3>
              <p>Daily AI task executions</p>
            </div>
            <button className="select-button">
              This week <ChevronDown size={15} />
            </button>
          </div>

          <div className="chart-summary">
            <strong>124</strong>
            <span> total executions</span>
            <span className="chart-growth">
              <ArrowUpRight size={14} /> 18.6%
            </span>
          </div>

          <div className="chart">
            <div className="chart-grid-lines">
              <span>100</span>
              <span>75</span>
              <span>50</span>
              <span>25</span>
              <span>0</span>
            </div>
            <div className="chart-bars">
              {chartData.map((item) => (
                <div className="bar-column" key={item.day}>
                  <div className="bar-area">
                    <motion.div
                      className="bar"
                      initial={{ height: 0 }}
                      animate={{ height: `${item.value}%` }}
                      transition={{ duration: 0.7 }}
                      title={`${item.value} executions`}
                    />
                  </div>
                  <span>{item.day}</span>
                </div>
              ))}
            </div>
          </div>
          <div className="chart-legend">
            <span><i /> Successful executions</span>
          </div>
        </section>

        <section className="panel activity-panel">
          <div className="panel-header">
            <div>
              <h3>Recent Activity</h3>
              <p>Latest workspace events</p>
            </div>
            <button className="text-button">View all</button>
          </div>

          <div className="activity-list">
            {activities.map((item, index) => {
              const Icon = item.icon;
              return (
                <div className="activity-item" key={index}>
                  <div className={`activity-icon ${item.color}`}>
                    <Icon size={17} />
                  </div>
                  <div className="activity-content">
                    <strong>{item.title}</strong>
                    <span>{item.detail}</span>
                    <small>{item.time}</small>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      <section className="panel runs-panel">
        <div className="panel-header">
          <div>
            <h3>Recent Runs</h3>
            <p>Monitor your latest AI executions</p>
          </div>
          <button className="text-button">View all runs <ArrowUpRight size={15} /></button>
        </div>

        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>RUN ID</th>
                <th>TASK</th>
                <th>STATUS</th>
                <th>DURATION</th>
                <th>AI COST</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((run) => (
                <tr key={run.id}>
                  <td className="run-id">{run.id}</td>
                  <td>
                    <strong className="task-name">{run.task}</strong>
                    <span className="project-name">{run.project}</span>
                  </td>
                  <td>
                    <span className={`status ${run.status.toLowerCase()}`}>
                      <i /> {run.status}
                    </span>
                  </td>
                  <td>{run.duration}</td>
                  <td className="run-cost">{run.cost}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <footer className="dashboard-footer">
        <span>AutoDev v1.0.0</span>
        <span><span className="footer-dot" /> All systems operational</span>
        <span>Built for developers, powered by AI.</span>
      </footer>
    </>
  );
}

function ComingSoon({ name, setActive }) {
  return (
    <div className="coming-soon">
      <div className="coming-icon"><Bot size={34} /></div>
      <h2>{name}</h2>
      <p>This section will be implemented in the next development phase.</p>
      <button className="primary-button" onClick={() => setActive("Overview")}>
        <LayoutDashboard size={16} /> Back to dashboard
      </button>
    </div>
  );
}

export default function App() {
  const [active, setActive] = useState("Overview");
  const [mobileOpen, setMobileOpen] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [search, setSearch] = useState("");

  return (
    <div className="app-shell">
      <Sidebar
        active={active}
        setActive={setActive}
        mobileOpen={mobileOpen}
        setMobileOpen={setMobileOpen}
      />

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
                placeholder="Search anything..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <kbd><Command size={11} /> K</kbd>
            </div>
          </div>

          <div className="topbar-actions">
            <span className="topbar-date">Workspace overview</span>
            <button className="icon-button notification-button" aria-label="Notifications">
              <Bell size={19} />
              <i />
            </button>
            <div className="topbar-user">VK</div>
          </div>
        </header>

        <div className="page-content">
          <AnimatePresence mode="wait">
            <motion.div
              key={active}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -5 }}
              transition={{ duration: 0.18 }}
            >
              {active === "Overview" ? (
                <Dashboard />
              ) : (
                <ComingSoon name={active} setActive={setActive} />
              )}
            </motion.div>
          </AnimatePresence>
        </div>

        <button
          className="floating-create"
          onClick={() => setModalOpen(true)}
        >
          <Plus size={18} /> New Project
        </button>
      </main>

      <AnimatePresence>
        {modalOpen && <CreateProjectModal close={() => setModalOpen(false)} />}
      </AnimatePresence>
    </div>
  );
}
