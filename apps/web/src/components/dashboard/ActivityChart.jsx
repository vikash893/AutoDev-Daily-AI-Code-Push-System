
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer
} from "recharts";

const activityData = [
  { day: "Mon", runs: 12, tasks: 8 },
  { day: "Tue", runs: 19, tasks: 14 },
  { day: "Wed", runs: 15, tasks: 11 },
  { day: "Thu", runs: 25, tasks: 18 },
  { day: "Fri", runs: 21, tasks: 16 },
  { day: "Sat", runs: 30, tasks: 22 },
  { day: "Sun", runs: 27, tasks: 19 }
];

export default function ActivityChart() {
  return (
    <div className="panel activity-panel">
      <div className="panel-heading">
        <div>
          <h3>Weekly Activity</h3>
          <p>Track your development activity</p>
        </div>

        <span className="chart-period">Last 7 days</span>
      </div>

      <div className="chart-container">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={activityData}>
            <defs>
              <linearGradient id="runsGradient" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#8b5cf6" stopOpacity={0.3} />
                <stop offset="95%" stopColor="#8b5cf6" stopOpacity={0} />
              </linearGradient>

              <linearGradient id="tasksGradient" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#22c55e" stopOpacity={0.2} />
                <stop offset="95%" stopColor="#22c55e" stopOpacity={0} />
              </linearGradient>
            </defs>

            <CartesianGrid stroke="#252536" strokeDasharray="3 3" />

            <XAxis
              dataKey="day"
              stroke="#77778c"
              tickLine={false}
              axisLine={false}
            />

            <YAxis
              stroke="#77778c"
              tickLine={false}
              axisLine={false}
            />

            <Tooltip
              contentStyle={{
                background: "#171725",
                border: "1px solid #303044",
                borderRadius: "10px",
                color: "#fff"
              }}
            />

            <Area
              type="monotone"
              dataKey="runs"
              stroke="#8b5cf6"
              strokeWidth={2}
              fill="url(#runsGradient)"
            />

            <Area
              type="monotone"
              dataKey="tasks"
              stroke="#22c55e"
              strokeWidth={2}
              fill="url(#tasksGradient)"
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>

      <div className="chart-legend">
        <span><i className="legend-purple" /> Runs</span>
        <span><i className="legend-green" /> Tasks</span>
      </div>
    </div>
  );
}
