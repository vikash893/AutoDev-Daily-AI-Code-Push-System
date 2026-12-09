const STEPS = [
  { key: "TASK_ANALYSIS", label: "1. Task Analysis" },
  { key: "REPO_ANALYSIS", label: "2. Repo Context" },
  { key: "CODE_GENERATION", label: "3. Gemini Code" },
  { key: "CODE_REVIEW", label: "4. AI Review" },
  { key: "TESTING", label: "5. Sandbox Test" },
  { key: "AUTO_FIX", label: "6. Auto-Fix" },
  { key: "FINAL_REVIEW", label: "7. Final Diff" },
  { key: "GITHUB_DELIVERY", label: "8. GitHub Delivery" },
];

export default function PipelineStepper({ currentStep, status }) {
  const currentIdx = Math.max(
    0,
    STEPS.findIndex((s) => s.key === currentStep),
  );
  const isSucceeded = status === "succeeded";
  const isReady = status === "awaiting_approval";
  const isFailed = status === "failed" || status === "needs_human";

  return (
    <div className="stepper-grid">
      {STEPS.map((step, idx) => {
        let stateClass = "";
        if (isSucceeded) {
          stateClass = "done";
        } else if (isReady) {
          if (idx <= 6) stateClass = "done";
        } else if (isFailed) {
          if (idx < currentIdx) stateClass = "done";
          else if (idx === currentIdx) stateClass = "failed";
        } else {
          if (idx < currentIdx) stateClass = "done";
          else if (idx === currentIdx) stateClass = "active";
        }

        return (
          <div key={step.key} className={`step-pill ${stateClass}`}>
            <span className="badge-dot" />
            <span>{step.label}</span>
          </div>
        );
      })}
    </div>
  );
}