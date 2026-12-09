# AutoDev — AI Prompt Contracts (`apps/ai`)

All AI prompts in `apps/ai` require strict JSON output (`responseMimeType: "application/json"`, `temperature: 0.2`) and pass through Zod schema validation with one automated JSON/schema repair retry if malformed.

## 1. Gemini Time-Bound Backlog Divider (`apps/ai/src/prompts/backlog.prompt.js`)

- **Purpose**: Decomposes a high-level user milestone into an ordered dependency graph (DAG) of actionable engineering subtasks aligned to pre-computed `timeSlots` (`daily`, `interval`, or `window`).
- **Inputs**:
  - `project`: `projectName`, `repoOwner`, `repoName`, `baseBranch`, `conventions`
  - `prompt`: User's milestone description
  - `timeSlots`: Array of `{ index, dayNumber, scheduledAt, localTime }` computed deterministically by `computeTimeBoundSlots()`
- **Required Output Schema**:
  ```json
  {
    "tasks": [
      {
        "taskId": "T-001",
        "title": "Short imperative task title",
        "description": "Concrete implementation scope referencing likely modules",
        "acceptance": ["Specific verifiable criterion", "Unit tests pass"],
        "priority": "urgent | high | normal | low",
        "dependsOn": ["T-000"],
        "filesHint": ["src/path/file.js"],
        "status": "todo",
        "dayNumber": 1,
        "scheduledAt": "2026-12-10T09:00:00.000Z"
      }
    ]
  }
  ```
- **Post-Generation Guarantees**:
  - `backlog.service.js` aligns each generated task's `dayNumber` and `scheduledAt` deterministically to the requested time slots so LLM clock drift cannot corrupt PR timing.

## 2. Patch Generator (`apps/ai/src/prompts/patch.prompt.js`)

- **Purpose**: Produces atomic, verifiable file changes from repository context without touching secrets or unrelated modules.
- **Inputs**:
  - `task`: Target task metadata, title, description, acceptance criteria
  - `conventions`: Project conventions (`conventions`)
  - `repoTree`: Filtered file paths
  - `contextFiles`: Prioritized files with `path`, `content`, and SHA-256 `expectedHash`
  - `previousPatch` & `errorOutput`: Included automatically when `attempt > 0` during retry recovery
- **Allowed Operations Schema (`@autodev/contracts/patch.schema`)**:
  - `create`: `{ action: "create", path, content }`
  - `replace`: `{ action: "replace", path, content, expectedHash? }`
  - `edit`: `{ action: "edit", path, search, replace }` (exact unique substring match)
- **Guardrail Checks**:
  - `detectTrivialTests(operations)` flags assertions such as `expect(true).toBe(true)` or empty test bodies as `warnings[]` surfaced in Run Details UI.
  - `apps/worker/src/pipeline/patch.js` re-validates every operation before disk mutation.
