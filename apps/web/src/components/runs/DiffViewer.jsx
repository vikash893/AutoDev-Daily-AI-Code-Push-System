export default function DiffViewer({ files = [] }) {
  if (!files.length) {
    return (
      <div className="empty-state panel">
        No modified files recorded for this execution yet.
      </div>
    );
  }

  return (
    <div>
      {files.map((file) => {
        const diffLines = String(file.diff || "").split("\n");
        return (
          <div key={file.path} className="diff-file-card">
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

            <div className="diff-lines mono">
              {diffLines.map((line, index) => {
                let cls = "diff-line";
                if (
                  line.startsWith("+") &&
                  !line.startsWith("+++")
                ) {
                  cls += " diff-line-add";
                } else if (
                  line.startsWith("-") &&
                  !line.startsWith("---")
                ) {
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
          </div>
        );
      })}
    </div>
  );
}