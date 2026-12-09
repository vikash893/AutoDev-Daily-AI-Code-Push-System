import { useCallback, useEffect, useState } from "react";
import { Download, ExternalLink, Play, Plus, Sparkles, Trash2, Upload, X } from "lucide-react";
import toast from "react-hot-toast";
import { statusClass } from "../components/logs/RunLogDrawer.jsx";
import { getApiErrorMessage, runsApi, tasksApi } from "../services/api.js";

const STATUS_TABS = ["all", "backlog", "todo", "in_progress", "in_review", "needs_human", "done"];

export default function TasksPage({ projects, selectedProjectId, onSelectProject, onOpenRun, onRefreshRuns }) {
  const [tasks, setTasks] = useState([]);
  const [loading, setLoading] = useState(false);
  const [statusFilter, setStatusFilter] = useState("all");
  const [createOpen, setCreateOpen] = useState(false);
  const [generateOpen, setGenerateOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);

  const [newTask, setNewTask] = useState({
    taskId: "",
    title: "",
    description: "",
    acceptanceText: "Tests and lint pass",
    priority: "normal",
    dependsOnText: "",
    filesHintText: "",
    status: "todo",
  });
  const [aiPrompt, setAiPrompt] = useState("");
  const [importJson, setImportJson] = useState("");
  const [busy, setBusy] = useState(false);

  const activeProjectId = selectedProjectId || projects[0]?.id || "";

  const fetchTasks = useCallback(async () => {
    if (!activeProjectId) {
      setTasks([]);
      return;
    }
    setLoading(true);
    try {
      const data = await tasksApi.list(activeProjectId);
      setTasks(data.tasks || []);
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Failed to load tasks"));
    } finally {
      setLoading(false);
    }
  }, [activeProjectId]);

  useEffect(() => {
    fetchTasks();
  }, [fetchTasks]);

  async function handleCreateTask(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const acceptance = newTask.acceptanceText
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean);
      const dependsOn = newTask.dependsOnText
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const filesHint = newTask.filesHintText
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);

      const payload = {
        ...(newTask.taskId.trim() ? { taskId: newTask.taskId.trim() } : {}),
        title: newTask.title.trim(),
        description: newTask.description.trim(),
        acceptance: acceptance.length > 0 ? acceptance : ["Requirements satisfied"],
        priority: newTask.priority,
        dependsOn,
        filesHint,
        status: newTask.status,
      };
      await tasksApi.create(activeProjectId, payload);
      toast.success("Task created");
      setCreateOpen(false);
      setNewTask({
        taskId: "",
        title: "",
        description: "",
        acceptanceText: "Tests and lint pass",
        priority: "normal",
        dependsOnText: "",
        filesHintText: "",
        status: "todo",
      });
      await fetchTasks();
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Failed to create task"));
    } finally {
      setBusy(false);
    }
  }

  async function handleGenerateTasks(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const data = await tasksApi.generate(activeProjectId, aiPrompt);
      toast.success(`AI generated ${data.tasks?.length || 0} tasks`);
      setGenerateOpen(false);
      setAiPrompt("");
      await fetchTasks();
    } catch (err) {
      toast.error(getApiErrorMessage(err, "AI task generation failed"));
    } finally {
      setBusy(false);
    }
  }

  async function handleImportTasks(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const parsed = JSON.parse(importJson);
      const list = Array.isArray(parsed) ? parsed : parsed.tasks;
      if (!Array.isArray(list)) throw new Error("Expected JSON array or { tasks: [...] }");
      await tasksApi.importTasks(activeProjectId, list);
      toast.success(`Imported ${list.length} tasks`);
      setImportOpen(false);
      setImportJson("");
      await fetchTasks();
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Failed to import tasks"));
    } finally {
      setBusy(false);
    }
  }

  async function handleExport() {
    try {
      const data = await tasksApi.exportTasks(activeProjectId);
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "tasks.json";
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Export failed"));
    }
  }

  async function handleStatusChange(task, nextStatus) {
    try {
      await tasksApi.update(activeProjectId, task.taskId, { status: nextStatus });
      toast.success(`Task ${task.taskId} moved to ${nextStatus}`);
      await fetchTasks();
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Failed to update task"));
    }
  }

  async function handleDelete(task) {
    try {
      await tasksApi.remove(activeProjectId, task.taskId);
      toast.success(`Deleted ${task.taskId}`);
      await fetchTasks();
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Failed to delete task"));
    }
  }

  async function handleRunTask(task) {
    try {
      const data = await runsApi.create(activeProjectId, { taskId: task.taskId, trigger: "manual" });
      toast.success(`Run queued for ${task.taskId}`);
      onRefreshRuns?.();
      onOpenRun?.(data.run.id);
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Failed to start run"));
    }
  }

  const visibleTasks = tasks.filter((t) => (statusFilter === "all" ? true : t.status === statusFilter));

  return (
    <div>
      <div className="page-heading">
        <div>
          <h1>Tasks</h1>
          <p>Manage backlog, dependencies, AI-generated tasks, and trigger autonomous worker runs.</p>
        </div>

        <div className="toolbar-actions">
          <select
            className="toolbar-select"
            value={activeProjectId}
            onChange={(e) => onSelectProject(e.target.value)}
            disabled={projects.length === 0}
          >
            {projects.length === 0 ? (
              <option value="">No projects available</option>
            ) : (
              projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.projectName} ({p.repoOwner}/{p.repoName})
                </option>
              ))
            )}
          </select>

          <button className="secondary-button" disabled={!activeProjectId} onClick={() => setGenerateOpen(true)}>
            <Sparkles size={15} /> AI Generate
          </button>
          <button className="secondary-button" disabled={!activeProjectId} onClick={() => setImportOpen(true)}>
            <Upload size={15} /> Import
          </button>
          <button className="secondary-button" disabled={!activeProjectId} onClick={handleExport}>
            <Download size={15} /> Export
          </button>
          <button className="primary-button" disabled={!activeProjectId} onClick={() => setCreateOpen(true)}>
            <Plus size={15} /> New Task
          </button>
        </div>
      </div>

      <div className="filter-pills">
        {STATUS_TABS.map((tab) => (
          <button
            key={tab}
            className={`pill-btn ${statusFilter === tab ? "active" : ""}`}
            onClick={() => setStatusFilter(tab)}
          >
            {tab.replace("_", " ")}
          </button>
        ))}
      </div>

      {!activeProjectId ? (
        <div className="panel empty-state">
          <p>Create a project first to add and run tasks.</p>
        </div>
      ) : loading ? (
        <div className="panel empty-state">
          <p>Loading tasks...</p>
        </div>
      ) : visibleTasks.length === 0 ? (
        <div className="panel empty-state">
          <p>No tasks in this view. Create one manually or use AI Generate.</p>
        </div>
      ) : (
        <div className="panel">
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Task</th>
                  <th>Priority</th>
                  <th>Status</th>
                  <th>Dependencies</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {visibleTasks.map((task) => (
                  <tr key={task.id || task.taskId}>
                    <td className="run-id">{task.taskId}</td>
                    <td>
                      <span className="task-name">{task.title}</span>
                      <span className="project-name">{task.description.slice(0, 120)}</span>
                      {task.prUrl && (
                        <a className="inline-pr-link" href={task.prUrl} target="_blank" rel="noreferrer">
                          PR #{task.prNumber || ""} <ExternalLink size={11} />
                        </a>
                      )}
                    </td>
                    <td>
                      <span className={`priority-pill ${task.priority}`}>{task.priority}</span>
                    </td>
                    <td>
                      <select
                        className={`inline-status ${statusClass(task.status)}`}
                        value={task.status}
                        onChange={(e) => handleStatusChange(task, e.target.value)}
                      >
                        <option value="backlog">backlog</option>
                        <option value="todo">todo</option>
                        <option value="in_progress">in_progress</option>
                        <option value="in_review">in_review</option>
                        <option value="needs_human">needs_human</option>
                        <option value="done">done</option>
                      </select>
                    </td>
                    <td>{task.dependsOn?.length ? task.dependsOn.join(", ") : "—"}</td>
                    <td>
                      <div className="row-actions">
                        <button
                          className="primary-button small"
                          onClick={() => handleRunTask(task)}
                          disabled={task.status === "done"}
                          title="Queue autonomous run"
                        >
                          <Play size={13} /> Run
                        </button>
                        <button className="danger-button small" onClick={() => handleDelete(task)} title="Delete task">
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {createOpen && (
        <div className="modal-backdrop" onClick={() => setCreateOpen(false)}>
          <div className="modal modal-wide" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div>
                <h2>New Task</h2>
                <p>Define acceptance criteria and optional file hints for the AI worker.</p>
              </div>
              <button className="icon-button" onClick={() => setCreateOpen(false)}>
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleCreateTask} className="modal-form">
              <div className="form-grid-2">
                <label>
                  <span>Task ID (optional)</span>
                  <input
                    placeholder="T-001"
                    value={newTask.taskId}
                    onChange={(e) => setNewTask({ ...newTask, taskId: e.target.value })}
                  />
                </label>
                <label>
                  <span>Priority</span>
                  <select
                    value={newTask.priority}
                    onChange={(e) => setNewTask({ ...newTask, priority: e.target.value })}
                  >
                    <option value="low">low</option>
                    <option value="normal">normal</option>
                    <option value="high">high</option>
                    <option value="urgent">urgent</option>
                  </select>
                </label>
              </div>
              <label>
                <span>Title</span>
                <input
                  required
                  placeholder="Implement health check endpoint"
                  value={newTask.title}
                  onChange={(e) => setNewTask({ ...newTask, title: e.target.value })}
                />
              </label>
              <label>
                <span>Description</span>
                <textarea
                  required
                  rows={3}
                  placeholder="Detailed instructions for the worker..."
                  value={newTask.description}
                  onChange={(e) => setNewTask({ ...newTask, description: e.target.value })}
                />
              </label>
              <label>
                <span>Acceptance Criteria (one per line)</span>
                <textarea
                  required
                  rows={2}
                  value={newTask.acceptanceText}
                  onChange={(e) => setNewTask({ ...newTask, acceptanceText: e.target.value })}
                />
              </label>
              <div className="form-grid-2">
                <label>
                  <span>Depends On (comma-separated taskIds)</span>
                  <input
                    placeholder="T-001, T-002"
                    value={newTask.dependsOnText}
                    onChange={(e) => setNewTask({ ...newTask, dependsOnText: e.target.value })}
                  />
                </label>
                <label>
                  <span>Files Hint (comma-separated)</span>
                  <input
                    placeholder="src/routes/health.js"
                    value={newTask.filesHintText}
                    onChange={(e) => setNewTask({ ...newTask, filesHintText: e.target.value })}
                  />
                </label>
              </div>
              <div className="modal-actions">
                <button type="button" className="secondary-button" onClick={() => setCreateOpen(false)}>
                  Cancel
                </button>
                <button type="submit" className="primary-button" disabled={busy}>
                  {busy ? "Saving..." : "Create Task"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {generateOpen && (
        <div className="modal-backdrop" onClick={() => setGenerateOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div>
                <h2>AI Generate Backlog</h2>
                <p>Describe your feature or milestone; apps/ai will generate structured tasks.</p>
              </div>
              <button className="icon-button" onClick={() => setGenerateOpen(false)}>
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleGenerateTasks} className="modal-form">
              <label>
                <span>Feature Prompt</span>
                <textarea
                  required
                  rows={4}
                  placeholder="Add JWT authentication, rate limiting, and unit tests..."
                  value={aiPrompt}
                  onChange={(e) => setAiPrompt(e.target.value)}
                />
              </label>
              <div className="modal-actions">
                <button type="button" className="secondary-button" onClick={() => setGenerateOpen(false)}>
                  Cancel
                </button>
                <button type="submit" className="primary-button" disabled={busy}>
                  <Sparkles size={15} /> {busy ? "Generating..." : "Generate Tasks"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {importOpen && (
        <div className="modal-backdrop" onClick={() => setImportOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div>
                <h2>Import Tasks JSON</h2>
                <p>Paste a JSON array of tasks or &#123; &quot;tasks&quot;: [...] &#125;.</p>
              </div>
              <button className="icon-button" onClick={() => setImportOpen(false)}>
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleImportTasks} className="modal-form">
              <textarea
                required
                rows={8}
                placeholder='{"tasks": [{"taskId": "T-001", "title": "...", "description": "...", "acceptance": ["..."]}]}'
                value={importJson}
                onChange={(e) => setImportJson(e.target.value)}
              />
              <div className="modal-actions">
                <button type="button" className="secondary-button" onClick={() => setImportOpen(false)}>
                  Cancel
                </button>
                <button type="submit" className="primary-button" disabled={busy}>
                  {busy ? "Importing..." : "Import"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
