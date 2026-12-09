
import { TrendingUp } from "lucide-react";

export default function StatCard({
  title,
  value,
  change,
  icon,
  color
}) {
  const Icon = icon;
  return (
    <div className="stat-card">
      <div className="stat-card-top">
        <span>{title}</span>
        <div className={`stat-icon ${color}`}>
          <Icon size={20} />
        </div>
      </div>

      <h2>{value}</h2>

      <div className="stat-change">
        <TrendingUp size={14} />
        <span>{change}</span>
        <small>vs last week</small>
      </div>
    </div>
  );
}
