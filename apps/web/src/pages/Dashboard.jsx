
import {
  FolderKanban,
  ListTodo,
  CheckCircle2,
  XCircle,
  Plus
} from "lucide-react";

import Sidebar from "../components/layout/Sidebar";
import Navbar from "../components/layout/Navbar";

import StatCard from "../components/dashboard/StatCard";
import ActivityChart from "../components/dashboard/ActivityChart";
import RecentProjects from "../components/dashboard/RecentProjects";
import RecentRuns from "../components/dashboard/RecentRuns";

export default function Dashboard() {
  return (
    <div className="app-layout">
      <Sidebar />

      <main className="main-content">
        <Navbar />

        <div className="dashboard-content">
          <div className="welcome-section">
            <div>
              <h1>Welcome back, Developer 👋</h1>
              <p>Here's what's happening with your projects today.</p>
            </div>

            <button className="create-button">
              <Plus size={17} />
              Create Project
            </button>
          </div>

          <div className="stats-grid">
            <StatCard
              title="Total Projects"
              value="12"
              change="+2.5%"
              icon={FolderKanban}
              color="purple"
            />

            <StatCard
              title="Active Tasks"
              value="28"
              change="+12.8%"
              icon={ListTodo}
              color="blue"
            />

            <StatCard
              title="Successful Runs"
              value="146"
              change="+8.4%"
              icon={CheckCircle2}
              color="green"
            />

            <StatCard
              title="Failed Runs"
              value="08"
              change="-2.1%"
              icon={XCircle}
              color="red"
            />
          </div>

          <div className="dashboard-middle">
            <ActivityChart />
          </div>

          <div className="dashboard-bottom">
            <RecentProjects />
            <RecentRuns />
          </div>
        </div>
      </main>
    </div>
  );
}
