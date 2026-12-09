import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  BranchIcon,
  ClockIcon,
  RepoIcon,
  SparkleIcon,
} from "../components/common/Icons.jsx";
import { useAuth, useToast } from "../context/AuthContext.jsx";
import {
  extractErrorMessage,
  reposApi,
  tasksApi,
} from "../services/api.js";

const PROMPT_TEMPLATES = [
  {
    label: "Responsive Auth Page",
    title: "Add responsive authentication page and validation",
    prompt:
      "Create a responsive authentication page with Google login, email login, and password reset functionality following the existing project conventions.",
  },
  {
    label: "REST API + Validation",
    title: "Add validated REST endpoint and error handling",
    prompt:
      "Inspect the existing backend architecture and add clean request validation, structured error handling, and health metrics.",
  },
  {
    label: "Unit Tests & Docs",
    title: "Add automated unit tests and update README documentation",
    prompt:
      "Inspect the core modules, add unit tests covering edge cases without modifying production behavior, and document usage in README.md.",
  },
];

export default function TaskWorkspacePage() {
  const { user } = useAuth();
  const { notify } = useToast();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const [repositories, setRepositories] = useState([]);
  const [selectedRepoIds, setSelectedRepoIds] = useState([]);
  const [repoConfigs, setRepoConfigs] = useState({});
  const [branchesByRepo, setBranchesByRepo] = useState({});

  const [title, setTitle] = useState("");
  const [prompt, setPrompt] = useState(searchParams.get("prompt") || "");
  const [constraints, setConstraints] = useState("");
  const [targetBranch, setTargetBranch] = useState("");
  const [executionMode, setExecutionMode] = useState(
    user?.securitySettings?.defaultExecutionMode || "autonomous",
  );
  const [priority, setPriority] = useState("medium");
  const [maxRetries, setMaxRetries] = useState(
    user?.securitySettings?.maxAgentRetries ?? 2,
  );
  const [expectedCompletionDate, setExpectedCompletionDate] = useState("");
  const [showAdvanced, setShowAdvanced] = useState(false);

  // Schedule state
  const [scheduleEnabled, setScheduleEnabled] = useState(false);
  const [runImmediately, setRunImmediately] = useState(true);
  const [scheduleType, setScheduleType] = useState("interval");
  const [intervalValue, setIntervalValue] = useState(30);
  const [intervalUnit, setIntervalUnit] = useState("minutes");
  const [startDate, setStartDate] = useState("");
  const [stages, setStages] = useState([
    {
      stepNumber: 1,
      title: "Create authentication system",
      prompt: "Implement user registration, login validation, and run verification checks.",
    },
    {
      stepNumber: 2,
      title: "Implement product listing APIs",
      prompt: "Create product catalog endpoints, search filtering, and test product APIs.",
    },
  ]);

  const [loadingRepos, setLoadingRepos] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const res = await reposApi.list({ connected: "true", all: "true" });
        const list = res.repositories || [];
        setRepositories(list);

        const preselected = list.filter((r) => r.isSelected).map((r) => r.id);
        const initialIds =
          preselected.length > 0
            ? preselected
            : list[0]
              ? [list[0].id]
              : [];
        setSelectedRepoIds(initialIds);

        const initialConfigs = {};
        for (const repo of list) {
          initialConfigs[repo.id] = {
            baseBranch: repo.selectedBranch || repo.defaultBranch || "main",
            subtaskPrompt: "",
          };
        }
        setRepoConfigs(initialConfigs);
      } catch {
        // Handled cleanly in empty state
      } finally {
        setLoadingRepos(false);
      }
    })();
  }, []);

  // Load branches lazily for selected repositories
  useEffect(() => {
    for (const repoId of selectedRepoIds) {
      if (!branchesByRepo[repoId]) {
        reposApi
          .branches(repoId)
          .then((res) => {
            setBranchesByRepo((prev) => ({
              ...prev,
              [repoId]: res.branches || [],
            }));
          })
          .catch(() => {});
      }
    }
  }, [selectedRepoIds, branchesByRepo]);

  const toggleRepository = (repoId) => {
    setSelectedRepoIds((prev) =>
      prev.includes(repoId)
        ? prev.filter((id) => id !== repoId)
        : [...prev, repoId],
    );
  };

  const applyTemplate = (tpl) => {
    if (!title.trim()) setTitle(tpl.title);
    setPrompt(tpl.prompt);
  };

  const addStage = () => {
    setStages((prev) => [
      ...prev,
      {
        stepNumber: prev.length + 1,
        title: `Milestone ${prev.length + 1}`,
        prompt: "",
      },
    ]);
  };

  const removeStage = (idx) => {
    setStages((prev) =>
      prev
        .filter((_, i) => i !== idx)
        .map((s, i) => ({ ...s, stepNumber: i + 1 })),
    );
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!selectedRepoIds.length) {
      notify("Select at least one GitHub repository", "error");
      return;
    }
    if (!prompt.trim() || prompt.trim().length < 10) {
      notify("Describe your task in at least 10 characters", "error");
      return;
    }

    const effectiveTitle =
      title.trim() ||
      prompt
        .trim()
        .split("\n")[0]
        .slice(0, 72);

    setSubmitting(true);
    try {
      const repositoryConfigs = selectedRepoIds.map((repoId) => ({
        repositoryId: repoId,
        baseBranch: repoConfigs[repoId]?.baseBranch || "main",
        subtaskPrompt: repoConfigs[repoId]?.subtaskPrompt || "",
      }));

      const res = await tasksApi.create({
        title: effectiveTitle,
        prompt: prompt.trim(),
        constraints: constraints.trim(),
        repositoryIds: selectedRepoIds,
        repositoryConfigs,
        targetBranch: targetBranch.trim(),
        createNewBranch: true,
        executionMode,
        priority,
        maxRetries: Number(maxRetries),
        expectedCompletionDate: expectedCompletionDate || null,
        runImmediately: scheduleEnabled ? runImmediately : true,
        schedule: scheduleEnabled
          ? {
              enabled: true,
              name: `${effectiveTitle} Schedule`,
              scheduleType,
              intervalValue: Number(intervalValue),
              intervalUnit,
              startDate: startDate || undefined,
              stages:
                scheduleType === "roadmap"
                  ? stages.filter((s) => s.title.trim() && s.prompt.trim())
                  : [],
            }
          : undefined,
      });

      notify(
        scheduleEnabled && !runImmediately
          ? "Task scheduled in persistent backend queue"
          : "Autonomous AI agent started analyzing your repository",
        "success",
      );
      navigate(`/tasks/${res.task.id}`);
    } catch (err) {
      notify(extractErrorMessage(err), "error");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div style={{ maxWidth: 880, margin: "0 auto" }}>
      <div className="page-header">
        <div>
          <h1 className="page-title">AI Task Workspace</h1>
          <p className="page-subtitle">
            Describe what you want built. Gemini will inspect existing code,
            implement changes, run an independent review and sandbox checks, and
            prepare a clean diff for your approval.
          </p>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="stack">
        {/* Primary Natural Language Prompt Box */}
        <div className="panel">
          <div className="panel-header" style={{ flexWrap: "wrap" }}>
            <div className="row">
              <SparkleIcon size={15} />
              <span style={{ fontWeight: 600, fontSize: 13.5 }}>
                Task Description
              </span>
            </div>

            <div className="row" style={{ gap: "0.35rem", flexWrap: "wrap" }}>
              {PROMPT_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.label}
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => applyTemplate(tpl)}
                >
                  {tpl.label}
                </button>
              ))}
            </div>
          </div>

          <div className="panel-body stack">
            <div className="field">
              <label className="field-label">Task Title</label>
              <input
                type="text"
                className="input"
                placeholder="e.g., Implement responsive authentication page with password reset"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
              />
            </div>

            <div className="field">
              <label className="field-label">
                Natural Language Prompt
              </label>
              <textarea
                className="textarea"
                style={{ minHeight: 150, fontSize: 13.5 }}
                placeholder="Describe the feature, bug fix, refactor, or tests in plain English. Gemini will automatically inspect related files, dependencies, and coding conventions before making changes..."
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                required
              />
            </div>
          </div>
        </div>

        {/* Repository & Branch Selector */}
        <div className="panel">
          <div className="panel-header">
            <div className="row">
              <RepoIcon size={15} />
              <span style={{ fontWeight: 600, fontSize: 13.5 }}>
                Target Repositories ({selectedRepoIds.length} selected)
              </span>
            </div>
            <Link to="/repositories" className="btn btn-ghost btn-sm">
              Manage Repositories
            </Link>
          </div>

          <div className="panel-body stack">
            {loadingRepos ? (
              <div style={{ color: "var(--text-muted)", fontSize: 13 }}>
                Loading connected repositories...
              </div>
            ) : repositories.length === 0 ? (
              <div className="row-between" style={{ flexWrap: "wrap" }}>
                <span style={{ color: "var(--text-secondary)", fontSize: 13 }}>
                  Connect your GitHub account and sync at least one repository
                  first.
                </span>
                <Link to="/repositories" className="btn btn-accent btn-sm">
                  Connect Repository →
                </Link>
              </div>
            ) : (
              <>
                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    gap: "0.5rem",
                  }}
                >
                  {repositories.map((repo) => {
                    const active = selectedRepoIds.includes(repo.id);
                    return (
                      <button
                        key={repo.id}
                        type="button"
                        onClick={() => toggleRepository(repo.id)}
                        className={`btn btn-sm ${active ? "btn-accent" : "btn-secondary"}`}
                      >
                        <span>{repo.fullName}</span>
                        {repo.language && (
                          <span style={{ opacity: 0.75, fontSize: 11 }}>
                            · {repo.language}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {/* Per-Repository Base Branch & Isolated Subtask Context */}
                {selectedRepoIds.length > 0 && (
                  <div className="stack" style={{ gap: "0.65rem", marginTop: 4 }}>
                    {selectedRepoIds.map((repoId) => {
                      const repo = repositories.find((r) => r.id === repoId);
                      if (!repo) return null;
                      const branches = branchesByRepo[repoId] || [];
                      const cfg = repoConfigs[repoId] || {};
                      return (
                        <div
                          key={repoId}
                          className="panel"
                          style={{
                            padding: "0.75rem 0.9rem",
                            background: "var(--bg-canvas)",
                          }}
                        >
                          <div
                            className="row-between"
                            style={{ flexWrap: "wrap", gap: "0.5rem" }}
                          >
                            <span
                              className="mono"
                              style={{ fontSize: 12.5, fontWeight: 600 }}
                            >
                              {repo.fullName}
                            </span>
                            <div className="row">
                              <BranchIcon size={13} />
                              <span
                                style={{
                                  fontSize: 12,
                                  color: "var(--text-secondary)",
                                }}
                              >
                                Base branch:
                              </span>
                              <select
                                className="select"
                                style={{
                                  width: 170,
                                  padding: "0.25rem 0.5rem",
                                  fontSize: 12,
                                }}
                                value={cfg.baseBranch || repo.defaultBranch}
                                onChange={(e) =>
                                  setRepoConfigs((prev) => ({
                                    ...prev,
                                    [repoId]: {
                                      ...prev[repoId],
                                      baseBranch: e.target.value,
                                    },
                                  }))
                                }
                              >
                                {branches.length === 0 ? (
                                  <option
                                    value={
                                      cfg.baseBranch || repo.defaultBranch
                                    }
                                  >
                                    {cfg.baseBranch || repo.defaultBranch}
                                  </option>
                                ) : (
                                  branches.map((b) => (
                                    <option key={b.name} value={b.name}>
                                      {b.name}
                                    </option>
                                  ))
                                )}
                              </select>
                            </div>
                          </div>

                          {selectedRepoIds.length > 1 && (
                            <div style={{ marginTop: "0.6rem" }}>
                              <input
                                type="text"
                                className="input"
                                placeholder={`Optional ${repo.name}-specific subtask notes (isolated context)...`}
                                value={cfg.subtaskPrompt || ""}
                                onChange={(e) =>
                                  setRepoConfigs((prev) => ({
                                    ...prev,
                                    [repoId]: {
                                      ...prev[repoId],
                                      subtaskPrompt: e.target.value,
                                    },
                                  }))
                                }
                              />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        {/* Execution Configuration & Optional Advanced Constraints */}
        <div className="panel">
          <div className="panel-header">
            <span style={{ fontWeight: 600, fontSize: 13.5 }}>
              Execution Configuration
            </span>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setShowAdvanced((prev) => !prev)}
            >
              {showAdvanced ? "Hide Constraints" : "Optional Constraints & Branch"}
            </button>
          </div>

          <div className="panel-body stack">
            <div className="grid-2">
              <div className="field">
                <label className="field-label">Execution Mode</label>
                <select
                  className="select"
                  value={executionMode}
                  onChange={(e) => setExecutionMode(e.target.value)}
                >
                  <option value="autonomous">
                    Autonomous (Analyze → Implement → Review → Sandbox Test)
                  </option>
                  <option value="review_before_push">
                    Strict Review Gate Before Delivery
                  </option>
                  <option value="plan_only">
                    Architecture & Implementation Plan Only (No Code Diff)
                  </option>
                </select>
              </div>

              <div className="field">
                <label className="field-label">Priority & Retry Budget</label>
                <div className="row">
                  <select
                    className="select"
                    value={priority}
                    onChange={(e) => setPriority(e.target.value)}
                  >
                    <option value="low">Low Priority</option>
                    <option value="medium">Medium Priority</option>
                    <option value="high">High Priority</option>
                    <option value="critical">Critical Priority</option>
                  </select>
                  <select
                    className="select"
                    value={maxRetries}
                    onChange={(e) => setMaxRetries(Number(e.target.value))}
                    title="Automatic AI self-correction limit"
                  >
                    <option value={0}>0 Retries</option>
                    <option value={1}>1 Auto-Fix Retry</option>
                    <option value={2}>2 Auto-Fix Retries</option>
                    <option value={3}>3 Auto-Fix Retries</option>
                  </select>
                </div>
              </div>
            </div>

            {showAdvanced && (
              <div className="stack" style={{ paddingTop: 4 }}>
                <div className="grid-2">
                  <div className="field">
                    <label className="field-label">
                      Custom Task Branch Name (Optional)
                    </label>
                    <input
                      type="text"
                      className="input mono"
                      placeholder="Auto-generated: autodev/task-slug-id"
                      value={targetBranch}
                      onChange={(e) => setTargetBranch(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label className="field-label">
                      Expected Completion Date (Optional)
                    </label>
                    <input
                      type="date"
                      className="input"
                      value={expectedCompletionDate}
                      onChange={(e) =>
                        setExpectedCompletionDate(e.target.value)
                      }
                    />
                  </div>
                </div>

                <div className="field">
                  <label className="field-label">
                    Constraints & Architectural Instructions (Optional)
                  </label>
                  <textarea
                    className="textarea"
                    style={{ minHeight: 72 }}
                    placeholder="e.g., Do not install external CSS libraries; preserve existing REST response shapes..."
                    value={constraints}
                    onChange={(e) => setConstraints(e.target.value)}
                  />
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Persistent Schedule & Multi-Day Roadmap Configuration */}
        <div className="panel">
          <div className="panel-header">
            <label className="row" style={{ cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={scheduleEnabled}
                onChange={(e) => setScheduleEnabled(e.target.checked)}
              />
              <ClockIcon size={15} />
              <span style={{ fontWeight: 600, fontSize: 13.5 }}>
                Configure Recurring Schedule or Multi-Day Roadmap
              </span>
            </label>
            <span style={{ fontSize: 12, color: "var(--text-muted)" }}>
              Persistent backend queue · Never pushes unreviewed code
            </span>
          </div>

          {scheduleEnabled && (
            <div className="panel-body stack">
              <div className="grid-2">
                <div className="field">
                  <label className="field-label">Schedule Pattern</label>
                  <select
                    className="select"
                    value={scheduleType}
                    onChange={(e) => {
                      setScheduleType(e.target.value);
                      if (e.target.value === "roadmap") {
                        setIntervalValue(1);
                        setIntervalUnit("days");
                      }
                    }}
                  >
                    <option value="interval">
                      Recurring Interval (e.g., every 30 minutes / 6 hours)
                    </option>
                    <option value="roadmap">
                      Multi-Stage / Multi-Day Roadmap (Day 1, Day 2, Day 3...)
                    </option>
                  </select>
                </div>

                <div className="field">
                  <label className="field-label">Execution Interval</label>
                  <div className="row">
                    <span style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>
                      Every
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={365}
                      className="input"
                      style={{ width: 88 }}
                      value={intervalValue}
                      onChange={(e) => setIntervalValue(e.target.value)}
                    />
                    <select
                      className="select"
                      value={intervalUnit}
                      onChange={(e) => setIntervalUnit(e.target.value)}
                    >
                      <option value="minutes">Minutes</option>
                      <option value="hours">Hours</option>
                      <option value="days">Days</option>
                    </select>
                  </div>
                </div>
              </div>

              <div className="grid-2">
                <div className="field">
                  <label className="field-label">
                    Start Date & Time (Optional — defaults to now)
                  </label>
                  <input
                    type="datetime-local"
                    className="input"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                  />
                </div>

                <div className="field" style={{ justifyContent: "flex-end" }}>
                  <label className="row" style={{ cursor: "pointer", paddingBottom: 6 }}>
                    <input
                      type="checkbox"
                      checked={runImmediately}
                      onChange={(e) => setRunImmediately(e.target.checked)}
                    />
                    <span style={{ fontSize: 13 }}>
                      Also run first execution immediately upon creation
                    </span>
                  </label>
                </div>
              </div>

              {scheduleType === "roadmap" && (
                <div className="stack" style={{ gap: "0.65rem" }}>
                  <div className="row-between">
                    <span className="field-label">
                      Phased Execution Milestones (1 execution per interval)
                    </span>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={addStage}
                    >
                      + Add Stage / Day
                    </button>
                  </div>

                  {stages.map((st, idx) => (
                    <div
                      key={idx}
                      className="panel"
                      style={{
                        padding: "0.75rem",
                        background: "var(--bg-canvas)",
                      }}
                    >
                      <div className="row-between" style={{ marginBottom: 6 }}>
                        <span className="badge badge-info">
                          Stage / Day {idx + 1}
                        </span>
                        {stages.length > 1 && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => removeStage(idx)}
                          >
                            Remove
                          </button>
                        )}
                      </div>
                      <div className="stack" style={{ gap: "0.5rem" }}>
                        <input
                          type="text"
                          className="input"
                          placeholder="Milestone title (e.g., Implement shopping cart)"
                          value={st.title}
                          onChange={(e) =>
                            setStages((prev) =>
                              prev.map((item, i) =>
                                i === idx
                                  ? { ...item, title: e.target.value }
                                  : item,
                              ),
                            )
                          }
                        />
                        <textarea
                          className="textarea"
                          style={{ minHeight: 60 }}
                          placeholder="Detailed instructions for this scheduled run..."
                          value={st.prompt}
                          onChange={(e) =>
                            setStages((prev) =>
                              prev.map((item, i) =>
                                i === idx
                                  ? { ...item, prompt: e.target.value }
                                  : item,
                              ),
                            )
                          }
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Submit Bar */}
        <div className="row-between" style={{ paddingTop: 4 }}>
          <span style={{ fontSize: 12.5, color: "var(--text-muted)" }}>
            Gemini runs server-side only · Changes require your explicit approval
            before GitHub push
          </span>
          <button
            type="submit"
            className="btn btn-primary btn-lg"
            disabled={submitting || selectedRepoIds.length === 0}
          >
            <SparkleIcon size={15} />
            <span>
              {submitting
                ? "Dispatching Autonomous Agent..."
                : scheduleEnabled && !runImmediately
                  ? "Schedule Autonomous Task"
                  : "Create & Run Autonomous Task"}
            </span>
          </button>
        </div>
      </form>
    </div>
  );
}