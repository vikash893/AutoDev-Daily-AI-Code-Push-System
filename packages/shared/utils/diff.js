export function computeUnifiedDiff(filePath, beforeText, afterText) {
  const oldLines =
    beforeText === null || beforeText === undefined
      ? []
      : String(beforeText).replace(/\r\n/g, "\n").split("\n");
  const newLines =
    afterText === null || afterText === undefined
      ? []
      : String(afterText).replace(/\r\n/g, "\n").split("\n");

  if (beforeText === null || beforeText === undefined) {
    const body = newLines.map((line) => `+${line}`).join("\n");
    return {
      diff: `--- /dev/null\n+++ b/${filePath}\n@@ -0,0 +1,${newLines.length} @@\n${body}`,
      additions: newLines.length,
      deletions: 0,
    };
  }

  if (afterText === null || afterText === undefined) {
    const body = oldLines.map((line) => `-${line}`).join("\n");
    return {
      diff: `--- a/${filePath}\n+++ /dev/null\n@@ -1,${oldLines.length} +0,0 @@\n${body}`,
      additions: 0,
      deletions: oldLines.length,
    };
  }

  // LCS-based compact unified diff for clear review inspection
  const maxMatrix = 1800;
  if (oldLines.length + newLines.length > maxMatrix) {
    let prefix = 0;
    while (
      prefix < oldLines.length &&
      prefix < newLines.length &&
      oldLines[prefix] === newLines[prefix]
    ) {
      prefix += 1;
    }
    let suffix = 0;
    while (
      suffix < oldLines.length - prefix &&
      suffix < newLines.length - prefix &&
      oldLines[oldLines.length - 1 - suffix] ===
        newLines[newLines.length - 1 - suffix]
    ) {
      suffix += 1;
    }
    const ctxStart = Math.max(0, prefix - 3);
    const oldEnd = oldLines.length - suffix;
    const newEnd = newLines.length - suffix;
    const ctxAfter = Math.min(3, suffix);
    const out = [];
    for (let i = ctxStart; i < prefix; i += 1) out.push(` ${oldLines[i]}`);
    let additions = 0;
    let deletions = 0;
    for (let i = prefix; i < oldEnd; i += 1) {
      out.push(`-${oldLines[i]}`);
      deletions += 1;
    }
    for (let i = prefix; i < newEnd; i += 1) {
      out.push(`+${newLines[i]}`);
      additions += 1;
    }
    for (let i = 0; i < ctxAfter; i += 1) {
      out.push(` ${oldLines[oldEnd + i]}`);
    }
    const header = `--- a/${filePath}\n+++ b/${filePath}\n@@ -${ctxStart + 1},${oldEnd - ctxStart + ctxAfter} +${ctxStart + 1},${newEnd - ctxStart + ctxAfter} @@`;
    return {
      diff: `${header}\n${out.join("\n")}`,
      additions,
      deletions,
    };
  }

  const m = oldLines.length;
  const n = newLines.length;
  const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      if (oldLines[i] === newLines[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  const ops = [];
  let i = 0;
  let j = 0;
  let additions = 0;
  let deletions = 0;
  while (i < m && j < n) {
    if (oldLines[i] === newLines[j]) {
      ops.push({ type: " ", line: oldLines[i], oldNo: i + 1, newNo: j + 1 });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ type: "-", line: oldLines[i], oldNo: i + 1, newNo: j + 1 });
      deletions += 1;
      i += 1;
    } else {
      ops.push({ type: "+", line: newLines[j], oldNo: i + 1, newNo: j + 1 });
      additions += 1;
      j += 1;
    }
  }
  while (i < m) {
    ops.push({ type: "-", line: oldLines[i], oldNo: i + 1, newNo: n });
    deletions += 1;
    i += 1;
  }
  while (j < n) {
    ops.push({ type: "+", line: newLines[j], oldNo: m, newNo: j + 1 });
    additions += 1;
    j += 1;
  }

  // Filter to context hunks of +/- 3 lines around changes
  const changedIndices = [];
  ops.forEach((op, idx) => {
    if (op.type !== " ") changedIndices.push(idx);
  });
  if (!changedIndices.length) {
    return { diff: "", additions: 0, deletions: 0 };
  }

  const keep = new Uint8Array(ops.length);
  for (const idx of changedIndices) {
    for (
      let k = Math.max(0, idx - 3);
      k <= Math.min(ops.length - 1, idx + 3);
      k += 1
    ) {
      keep[k] = 1;
    }
  }

  const hunks = [];
  let idx = 0;
  while (idx < ops.length) {
    if (!keep[idx]) {
      idx += 1;
      continue;
    }
    const start = idx;
    while (idx < ops.length && keep[idx]) idx += 1;
    const slice = ops.slice(start, idx);
    const oldStart = slice[0].oldNo || 1;
    const newStart = slice[0].newNo || 1;
    const oldCount = slice.filter((item) => item.type !== "+").length;
    const newCount = slice.filter((item) => item.type !== "-").length;
    hunks.push(
      `@@ -${oldStart},${oldCount} +${newStart},${newCount} @@\n${slice
        .map((item) => `${item.type}${item.line}`)
        .join("\n")}`,
    );
  }

  return {
    diff: `--- a/${filePath}\n+++ b/${filePath}\n${hunks.join("\n")}`,
    additions,
    deletions,
  };
}