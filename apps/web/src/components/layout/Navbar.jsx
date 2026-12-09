
import {
  Search,
  Bell,
  Plus
} from "lucide-react";

export default function Navbar() {
  return (
    <header className="navbar">
      <div className="breadcrumb">
        Workspace <span>/</span> Dashboard
      </div>

      <div className="navbar-actions">
        <div className="search-box">
          <Search size={17} />
          <input placeholder="Search anything..." />
          <kbd>⌘ K</kbd>
        </div>

        <button className="icon-button" aria-label="Notifications">
          <Bell size={19} />
        </button>

        <button className="create-button">
          <Plus size={17} />
          New Project
        </button>
      </div>
    </header>
  );
}
