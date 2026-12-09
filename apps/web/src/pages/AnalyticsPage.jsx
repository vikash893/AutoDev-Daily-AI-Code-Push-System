import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

const STATUS_COLORS = {
  succeeded: "#3fb950",
  failed: "#f85149",
  needs_human: "#d29922",
  cancelled: "#8b949e",
  running: "#7c3aed",
  queued: "#388bfd",
};

export default function AnalyticsPage({ projects, runs }) {
  const totalRuns = runs.length;
  const succeeded = runs.filter((r) => r.status === "succeeded").length;
  const successRate = totalRuns > 0 ? Math.round((succeeded / totalRuns) * 100) : 0;
  const totalCostPaise = runs.reduce((sum, r) => sum + (Number(r.costPaise) || 0), 0);
  const completedRuns = runs.filter((r) => typeof r.duration === "number" && r.duration > 0);
  const avgDurationSec =
    completedRuns.length > 0
      ? Math.round(completedRuns.reduce((sum, r) => sum + r.duration, 0) / completedRuns.length / 1000)
      : 0;

  const statusCounts = Object.entries(
    runs.reduce((acc, r) => {
      acc[r.status] = (acc[r.status] || 0) + 1;
      return acc;
    }, {}),
  ).map(([name, value]) => ({ name, value, color: STATUS_COLORS[name] || "#7c3aed" }));

  const perProject = projects.map((p) => {
    const projectRuns = runs.filter((r) => String(r.projectId) === String(p.id));
    return {
      name: p.projectName.slice(0, 14),
      succeeded: projectRuns.filter((r) => r.status === "succeeded").length,
      failed: projectRuns.filter((r) => ["failed", "needs_human"].includes(r.status)).length,
      costPaise: projectRuns.reduce((s, r) => s + (Number(r.costPaise) || 0), 0),
    };
  });

  return (
    <div>
      <div className="page-heading">
        <div>
          <h1>Analytics & Costs</h1>
          <p>Success rates, execution durations, and AI token spend across your workspace.</p>
        </div>
      </div>

      <section className="stats-grid">
        <div className="stat-card">
          <p>Success Rate</p>
          <h2>{successRate}%</h2>
          <span className="trend">
            {succeeded} / {totalRuns} runs
          </span>
        </div>
        <div className="stat-card">
          <p>Total AI Cost</p>
          <h2>{totalCostPaise} p</h2>
          <span className="trend">₹{(totalCostPaise / 100).toFixed(2)}</span>
        </div>
        <div className="stat-card">
          <p>Avg Duration</p>
          <h2>{avgDurationSec}s</h2>
          <span className="trend">{completedRuns.length} completed runs</span>
        </div>
        <div className="stat-card">
          <p>Active Projects</p>
          <h2>{projects.filter((p) => p.isActive).length}</h2>
          <span className="trend">{projects.length} total projects</span>
        </div>
      </section>

      <section className="dashboard-grid">
        <div className="panel chart-panel">
          <div className="panel-head">
            <div>
              <h3>Runs by Project</h3>
              <span>Succeeded vs failed / needs human</span>
            </div>
          </div>
          <div className="chart-box">
            {perProject.length === 0 ? (
              <div className="empty-state">No project data yet.</div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={perProject}>
                  <CartesianGrid stroke="#30363d" strokeDasharray="3 3" />
                  <XAxis dataKey="name" stroke="#8b949e" tickLine={false} axisLine={false} />
                  <YAxis allowDecimals={false} stroke="#8b949e" tickLine={false} axisLine={false} />
                  <Tooltip
                    contentStyle={{
                      background: "#161b22",
                      border: "1px solid #30363d",
                      borderRadius: "8px",
                      color: "#e6edf3",
                    }}
                  />
                  <Bar dataKey="succeeded" fill="#3fb950" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="failed" fill="#f85149" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        <div className="panel">
          <div className="panel-head">
            <div>
              <h3>Outcome Breakdown</h3>
              <span>Distribution by run status</span>
            </div>
          </div>
          <div className="chart-box">
            {statusCounts.length === 0 ? (
              <div className="empty-state">No runs recorded yet.</div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={statusCounts} dataKey="value" nameKey="name" innerRadius={50} outerRadius={85} paddingAngle={3}>
                    {statusCounts.map((entry) => (
                      <Cell key={entry.name} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip
                    contentStyle={{
                      background: "#161b22",
                      border: "1px solid #30363d",
                      borderRadius: "8px",
                      color: "#e6edf3",
                    }}
                  />
                </PieChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
