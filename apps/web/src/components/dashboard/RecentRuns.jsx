
import {
  CheckCircle2,
  XCircle,
  Clock,
  ArrowUpRight
} from "lucide-react";

const runs = [
  {
    name: "AI Code Assistant",
    branch: "main",
    time: "2 minutes ago",
    duration: "1m 24s",
    status: "success"
  },
  {
    name: "E-Commerce API",
    branch: "feature/auth",
    time: "18 minutes ago",
    duration: "2m 10s",
    status: "failed"
  },
  {
    name: "Portfolio Website",
    branch: "main",
    time: "1 hour ago",
    duration: "48s",
    status: "success"
  },
  {
    name: "AI Code Assistant",
    branch: "dev",
    time: "3 hours ago",
    duration: "1m 52s",
    status: "running"
  }
];

export default function RecentRuns() {
  return (
    <div className="panel runs-panel">
      <div className="panel-heading">
        <div>
          <h3>Recent Runs</h3>
          <p>Latest workflow executions</p>
        </div>

        <button className="text-button">
          View all <ArrowUpRight size={15} />
        </button>
      </div>

      <div className="runs-list">
        {runs.map((run, index) => (
          <div className="run-item" key={index}>
            <div className={`run-status ${run.status}`}>
              {run.status === "success" && <CheckCircle2 size={19} />}
              {run.status === "failed" && <XCircle size={19} />}
              {run.status === "running" && <Clock size={19} />}
            </div>

            <div className="run-info">
              <strong>{run.name}</strong>
              <small>{run.branch} · {run.time}</small>
            </div>

            <span className="run-duration">{run.duration}</span>

            <span className={`run-label ${run.status}`}>
              {run.status}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
