import { useState } from "react";

function splitSideBySideLines(originalText, newText) {
  const oldLines =
    originalText === null || originalText === undefined
      ? []
      : String(originalText).replace(/\r\n/g, "\n").split("\n");
  const newLines =
    newText === null || newText === undefined
      ? []
      : String(newText).replace(/\r\n/g, "\n").split("\n");

  const maxLen = Math.max(oldLines.length, newLines.length);
  const rows = [];
  for (let i = 0; i < maxLen; i += 1) {
    const left = oldLines[i];
    const right = newLines[i];
    const changed = left !== right;
    rows.push({
      lineNo: i + 1,
      left: left ?? "",
      right: right ?? "",
      leftRemoved: changed && left !== undefined,
      rightAdded: changed && right !== undefined,
    });
  }
  return rows;
}

export default function DiffViewer({ files = [] }) {
  const [mode, setMode] = useState("unified");

  if (!files.length) {
    return (
      <div className="empty-state panel">
        No modified files recorded for this execution yet.
      </div>
    );
  }

  const totalAdd = files.reduce((acc, f) => acc + (f.additions || 0), 0);
  const totalDel = files.reduce((acc, f) => acc + (f.deletions || 0), 0);

  return (
    <div className="stack" style={{ gap: "0.85rem" }}>
      <div className="panel panel-body row-between" style={{ padding: "0.7rem 1rem", flexWrap: "wrap" }}>
        <div className="row" style={{ flexWrap: "wrap", gap: "0.45rem" }}>
          <span style={{ fontSize: 12.5, fontWeight: 600 }}>
            {files.length} changed file(s)
          </span>
          <span className="mono" style={{ fontSize: 12, color: "var(--success)" }}>
            +{totalAdd}
          </span>
          <span className="mono" style={{ fontSize: 12, color: "var(--danger)" }}>
            -{totalDel}
          </span>
        </div>

        <div className="row" style={{ gap: "0.35rem" }}>
          <button
            type="button"
            className={`btn btn-sm ${mode === "unified" ? "btn-primary" : "btn-secondary"}`}
            onClick={() => setMode("unified")}
          >
            Unified
          </button>
          <button
            type="button"
            className={`btn btn-sm ${mode === "split" ? "btn-primary" : "btn-secondary"}`}
            onClick={() => setMode("split")}
          >
            Side-by-Side
          </button>
        </div>
      </div>

      {files.map((file) => {
        const diffLines = String(file.diff || "").split("\n");
        const splitRows =
          mode === "split"
            ? splitSideBySideLines(file.originalContent, file.newContent)
            : [];

        return (
          <div key={file.path} className="diff-file-card" style={{ marginBottom: 0 }}>
            <div className="diff-file-header">
              <div className="row">
                <span className="badge">{file.action}</span>
                <span className="mono" style={{ fontWeight: 500 }}>
                  {file.path}
                </span>
              </div>
              <div className="row mono" style={{ fontSize: 12 }}>
                <span style={{ color: "var(--success)" }}>
                  +{file.additions || 0}
                </span>
                <span style={{ color: "var(--danger)" }}>
                  -{file.deletions || 0}
                </span>
              </div>
            </div>

            {mode === "unified" ? (
              <div className="diff-lines mono">
                {diffLines.map((line, index) => {
                  let cls = "diff-line";
                  if (line.startsWith("+") && !line.startsWith("+++")) {
                    cls += " diff-line-add";
                  } else if (line.startsWith("-") && !line.startsWith("---")) {
                    cls += " diff-line-del";
                  } else if (line.startsWith("@@")) {
                    cls += " diff-line-hunk";
                  }
                  return (
                    <div key={`${file.path}-${index}`} className={cls}>
                      {line || " "}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="diff-split-grid mono">
                <div className="diff-split-col">
                  {splitRows.map((row) => (
                    <div
                      key={`l-${row.lineNo}`}
                      className={`diff-line ${row.leftRemoved ? "diff-line-del" : ""}`}
                    >
                      <span style={{ color: "var(--text-muted)", width: 34, flexShrink: 0 }}>
                        {row.lineNo}
                      </span>
                      <span>{row.left || " "}</span>
                    </div>
                  ))}
                </div>
                <div className="diff-split-col">
                  {splitRows.map((row) => (
                    <div
                      key={`r-${row.lineNo}`}
                      className={`diff-line ${row.rightAdded ? "diff-line-add" : ""}`}
                    >
                      <span style={{ color: "var(--text-muted)", width: 34, flexShrink: 0 }}>
                        {row.lineNo}
                      </span>
                      <span>{row.right || " "}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
