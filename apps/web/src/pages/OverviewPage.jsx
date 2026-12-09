import {
  Activity,
  AlertCircle,
  CheckCircle2,
  FolderGit2,
  GitBranch,
  Play,
  Plus,
  Sparkles,
  Zap,
} from "lucide-react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatDuration, statusClass } from "../components/logs/RunLogDrawer.jsx";

function buildWeeklyChart(runs) {
  const days = [];
  const today = new Date();
  for (let i = 6; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(today.getDate() - i);
    const key = d.toISOString().slice(0, 10);
    days.push({
      key,
      day: d.toLocaleDateString("en-US", { weekday: "short" }),
      runs: 0,
      succeeded: 0,
    });
  }
  const byKey = new Map(days.map((d) => [d.key, d]));
  for (const run of runs) {
    const dateKey = (run.createdAt || "").slice(0, 10);
    const bucket = byKey.get(dateKey);
    if (bucket) {
      bucket.runs += 1;
      if (run.status === "succeeded") bucket.succeeded += 1;
    }
  }
  return days;
}

export default function OverviewPage({
  projects,
  runs,
  tasksCount,
  loading,
  onNavigate,
  onOpenNewProject,
  onSelectRun,
  onSelectProjectTasks,
}) {
  const succeededCount = runs.filter((r) => r.status === "succeeded").length;
  const failedCount = runs.filter((r) => ["failed", "needs_human"].includes(r.status)).length;
  const totalCostPaise = runs.reduce((acc, r) => acc + (Number(r.costPaise) || 0), 0);
  const chartData = buildWeeklyChart(runs);

  const stats = [
    {
      title: "Total Projects",
      value: String(projects.length),
      note: `${projects.filter((p) => p.isActive).length} active`,
      icon: FolderGit2,
      color: "purple",
    },
    {
      title: "Tracked Tasks",
      value: String(tasksCount),
      note: "across projects",
      icon: CheckCircle2,
      color: "blue",
    },
    {
      title: "Successful Runs",
      value: String(succeededCount),
      note: `${runs.length} total runs`,
      icon: Zap,
      color: "green",
    },
    {
      title: "Failed / Human",
      value: String(failedCount),
      note: `${totalCostPaise} paise total cost`,
      icon: AlertCircle,
      color: "red",
    },
  ];

  return (
    <div>
      <div className="page-heading">
        <div>
          <h1>Workspace Overview</h1>
          <p>Live autonomous engineering activity across your connected repositories.</p>
        </div>
        <button className="primary-button" onClick={onOpenNewProject}>
          <Plus size={16} /> New Project
        </button>
      </div>

      <section className="stats-grid">
        {stats.map((stat) => {
          const Icon = stat.icon;
          return (
            <div className="stat-card" key={stat.title}>
              <div className="stat-top">
                <div className={`stat-icon ${stat.color}`}>
                  <Icon size={18} />
                </div>
                <span className="trend">{stat.note}</span>
              </div>
              <h2>{loading ? "…" : stat.value}</h2>
              <p>{stat.title}</p>
            </div>
          );
        })}
      </section>

      <section className="dashboard-grid">
        <div className="panel chart-panel">
          <div className="panel-head">
            <div>
              <h3>7-Day Execution Trend</h3>
              <span>Total runs vs succeeded runs</span>
            </div>
            <button className="ghost-link" onClick={() => onNavigate("Analytics")}>
              View analytics
            </button>
          </div>
          <div className="chart-box">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartData}>
                <defs>
                  <linearGradient id="overviewRuns" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#7c3aed" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#7c3aed" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="overviewSuccess" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#3fb950" stopOpacity={0.25} />
                    <stop offset="95%" stopColor="#3fb950" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="#30363d" strokeDasharray="3 3" />
                <XAxis dataKey="day" stroke="#8b949e" tickLine={false} axisLine={false} />
                <YAxis allowDecimals={false} stroke="#8b949e" tickLine={false} axisLine={false} />
                <Tooltip
                  contentStyle={{
                    background: "#161b22",
                    border: "1px solid #30363d",
                    borderRadius: "8px",
                    color: "#e6edf3",
                  }}
                />
                <Area type="monotone" dataKey="runs" stroke="#7c3aed" fill="url(#overviewRuns)" strokeWidth={2} />
                <Area type="monotone" dataKey="succeeded" stroke="#3fb950" fill="url(#overviewSuccess)" strokeWidth={2} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="panel">
          <div className="panel-head">
            <div>
              <h3>Connected Projects</h3>
              <span>Click to manage tasks & runs</span>
            </div>
            <button className="ghost-link" onClick={() => onNavigate("Projects")}>
              All projects
            </button>
          </div>

          {projects.length === 0 ? (
            <div className="empty-state">
              <Sparkles size={22} />
              <p>No projects yet. Create one to start autonomous runs.</p>
              <button className="primary-button" onClick={onOpenNewProject}>
                <Plus size={15} /> Create Project
              </button>
            </div>
          ) : (
            <div className="project-mini-list">
              {projects.slice(0, 5).map((project) => (
                <button
                  key={project.id}
                  className="project-mini-item"
                  onClick={() => onSelectProjectTasks(project.id)}
                >
                  <div className="project-mini-left">
                    <FolderGit2 size={17} />
                    <div>
                      <strong>{project.projectName}</strong>
                      <small>
                        {project.repoOwner}/{project.repoName} · <GitBranch size={11} /> {project.baseBranch}
                      </small>
                    </div>
                  </div>
                  <span className={`status ${project.isActive ? "success" : "failed"}`}>
                    <i /> {project.isActive ? "active" : "paused"}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </section>

      <section className="panel" style={{ marginTop: 22 }}>
        <div className="panel-head">
          <div>
            <h3>Recent Worker Runs</h3>
            <span>Click any run to open the live SSE log stream</span>
          </div>
          <button className="ghost-link" onClick={() => onNavigate("Runs")}>
            <Activity size={14} /> View all runs
          </button>
        </div>

        {runs.length === 0 ? (
          <div className="empty-state">
            <Play size={20} />
            <p>No runs triggered yet. Open a project's Tasks page and click Run.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Run ID</th>
                  <th>Task / Project</th>
                  <th>Status</th>
                  <th>Duration</th>
                  <th>Cost</th>
                </tr>
              </thead>
              <tbody>
                {runs.slice(0, 8).map((run) => (
                  <tr key={run.id} className="clickable-row" onClick={() => onSelectRun(run.id)}>
                    <td className="run-id">#{run.id.slice(-6)}</td>
                    <td>
                      <span className="task-name">{run.taskId}</span>
                      <span className="project-name">{run.projectName || run.projectId}</span>
                    </td>
                    <td>
                      <span className={`status ${statusClass(run.status)}`}>
                        <i /> {run.status}
                      </span>
                    </td>
                    <td>{formatDuration(run.duration)}</td>
                    <td className="run-cost">{run.costPaise ?? 0} p</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
