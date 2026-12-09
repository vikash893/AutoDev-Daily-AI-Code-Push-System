
import {
  LayoutDashboard,
  FolderKanban,
  ListTodo,
  PlayCircle,
  ChartNoAxesCombined,
  Settings,
  Code2,
  GitBranch
} from "lucide-react";

const menuItems = [
  { name: "Dashboard", icon: LayoutDashboard },
  { name: "Projects", icon: FolderKanban },
  { name: "Tasks", icon: ListTodo },
  { name: "Runs", icon: PlayCircle },
  { name: "Analytics", icon: ChartNoAxesCombined },
  { name: "Settings", icon: Settings }
];

export default function Sidebar() {
  return (
    <aside className="sidebar">
      <div className="logo">
        <div className="logo-icon">
          <Code2 size={23} />
        </div>
        <h2>
          AutoDev<span>.</span>
        </h2>
      </div>

      <div className="workspace-label">WORKSPACE</div>

      <nav className="sidebar-nav">
        {menuItems.map((item, index) => {
          const Icon = item.icon;

          return (
            <a
              href="#"
              key={item.name}
              className={`nav-item ${index === 0 ? "active" : ""}`}
            >
              <Icon size={19} />
              <span>{item.name}</span>
            </a>
          );
        })}
      </nav>

      <div className="sidebar-bottom">
        <div className="github-card">
          <GitBranch size={20} />
          <div>
            <strong>GitHub</strong>
            <small>Connect your account</small>
          </div>
        </div>

        <div className="user-profile">
          <div className="avatar">V</div>
          <div>
            <strong>Developer</strong>
            <small>Free Workspace</small>
          </div>
        </div>
      </div>
    </aside>
  );
}
