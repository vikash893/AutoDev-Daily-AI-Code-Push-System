
import { FolderGit2, ArrowUpRight, MoreHorizontal } from "lucide-react";

const projects = [
  {
    name: "AI Code Assistant",
    description: "Intelligent code generation platform",
    language: "Python",
    status: "Active",
    progress: 75,
    color: "purple"
  },
  {
    name: "E-Commerce API",
    description: "Backend services and REST APIs",
    language: "JavaScript",
    status: "Active",
    progress: 55,
    color: "green"
  },
  {
    name: "Portfolio Website",
    description: "Personal developer portfolio",
    language: "React",
    status: "Completed",
    progress: 100,
    color: "blue"
  }
];

export default function RecentProjects() {
  return (
    <div className="panel projects-panel">
      <div className="panel-heading">
        <div>
          <h3>Recent Projects</h3>
          <p>Your latest development projects</p>
        </div>

        <button className="text-button">
          View all <ArrowUpRight size={15} />
        </button>
      </div>

      <div className="project-list">
        {projects.map((project) => (
          <div className="project-item" key={project.name}>
            <div className={`project-icon ${project.color}`}>
              <FolderGit2 size={21} />
            </div>

            <div className="project-info">
              <strong>{project.name}</strong>
              <small>{project.description}</small>

              <div className="progress-track">
                <div
                  className={`progress-fill ${project.color}`}
                  style={{ width: `${project.progress}%` }}
                />
              </div>
            </div>

            <div className="project-meta">
              <span className={`status-pill ${project.status.toLowerCase()}`}>
                {project.status}
              </span>
              <small>{project.language}</small>
            </div>

            <button className="more-button" aria-label={`More options for ${project.name}`}>
              <MoreHorizontal size={19} />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
