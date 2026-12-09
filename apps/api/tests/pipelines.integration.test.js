import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import mongoose from "mongoose";
import { encryptSecret, sha256Hex } from "@autodev/shared";
import { connectDatabase, disconnectDatabase } from "../src/config/db.js";
import { getEnv } from "../src/config/env.js";
import {
  CodeReview,
  GeneratedChange,
  GitHubConnection,
  Repository,
  Task,
  TaskExecution,
  TaskRepository,
  TestResult,
  User,
} from "../src/models/index.js";
import {
  approveAndDeliverExecution,
  executeAutonomousPipeline,
} from "../src/services/agentRunner.service.js";

const TEST_DB_URI =
  process.env.TEST_MONGODB_URI ||
  "mongodb://127.0.0.1:27017/autodev_pipeline_test";

let mongoAvailable = false;
try {
  await connectDatabase(TEST_DB_URI);
  mongoAvailable = mongoose.connection.readyState === 1;
} catch {
  mongoAvailable = false;
}

test(
  "Autonomous 8-step pipeline runs analysis, codegen, review, sandbox test, auto-fix retry, and approved GitHub PR delivery",
  { skip: !mongoAvailable },
  async () => {
    let generateCalls = 0;
    const githubCalls = [];
    const existingAppContent = "export const version = 1;\n";

    // Local mock AI HTTP server honoring @autodev/ai REST contract
    const mockAiServer = http.createServer(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = chunks.length
        ? JSON.parse(Buffer.concat(chunks).toString("utf8"))
        : {};
      res.setHeader("Content-Type", "application/json");

      if (req.url === "/api/v1/ai/analyze-task") {
        assert.ok(body.repository?.fullName);
        return res.end(
          JSON.stringify({
            plan: {
              summary: "Add greeting helper and update version export",
              detectedStack: {
                language: "JavaScript",
                framework: "Node ESM",
                packageManager: "npm",
                testRunner: "node:test",
                conventionsSummary: "ES modules",
              },
              subtasks: [
                {
                  id: "sub-1",
                  title: "Create greeting module",
                  description: "Export greet(name) helper",
                  targetFiles: ["src/greet.js"],
                },
              ],
              affectedFiles: [
                {
                  path: "src/greet.js",
                  action: "create",
                  reason: "New greeting utility",
                },
                {
                  path: "src/index.js",
                  action: "modify",
                  reason: "Re-export greet",
                },
              ],
              implementationSteps: ["Create src/greet.js", "Export from src/index.js"],
              risksAndSafeguards: ["Keep existing version export"],
            },
            meta: { model: "gemini-2.5-flash", latencyMs: 15, tokenUsage: {} },
          }),
        );
      }

      if (req.url === "/api/v1/ai/generate-code") {
        generateCalls += 1;
        if (generateCalls === 1) {
          // Deliberate syntax error on Attempt 1 to verify Sandbox + Auto-Fix loop!
          return res.end(
            JSON.stringify({
              patch: {
                summary: "Initial attempt with syntax bug",
                operations: [
                  {
                    action: "create",
                    path: "src/greet.js",
                    content: "export function greet(name { return `Hi ${name}`; }\n",
                  },
                ],
              },
              meta: { model: "gemini-2.5-flash", latencyMs: 12, tokenUsage: {} },
            }),
          );
        }

        // Attempt 2 fixes syntax error and cleanly edits src/index.js
        return res.end(
          JSON.stringify({
            patch: {
              summary: "Fixed syntax and exported greet helper cleanly",
              operations: [
                {
                  action: "create",
                  path: "src/greet.js",
                  content: "export function greet(name) {\n  return `Hi ${name}`;\n}\n",
                },
                {
                  action: "replace",
                  path: "src/index.js",
                  expectedHash: sha256Hex(existingAppContent),
                  content:
                    'export const version = 1;\nexport { greet } from "./greet.js";\n',
                },
              ],
            },
            meta: { model: "gemini-2.5-flash", latencyMs: 14, tokenUsage: {} },
          }),
        );
      }

      if (req.url === "/api/v1/ai/review-code") {
        return res.end(
          JSON.stringify({
            review: {
              verdict: "approved",
              score: 96,
              summary: "Clean ESM implementation matching repository style.",
              unnecessaryChangesDetected: false,
              categories: {
                codeQuality: 96,
                logic: 98,
                security: 100,
                performance: 95,
                conventions: 95,
                requirementCoverage: 95,
              },
              issues: [],
            },
            meta: { model: "gemini-2.5-flash", latencyMs: 10, tokenUsage: {} },
          }),
        );
      }

      if (req.url === "/api/v1/ai/summarize-delivery") {
        return res.end(
          JSON.stringify({
            summary: {
              commitMessage: "feat: add greet helper and export from index",
              prTitle: "AutoDev: Add greet helper",
              explanation: "Created src/greet.js and exported it from src/index.js.",
              highlights: ["Added greet(name)", "Preserved version export"],
            },
            meta: { model: "gemini-2.5-flash", latencyMs: 8, tokenUsage: {} },
          }),
        );
      }

      res.statusCode = 404;
      res.end(JSON.stringify({ message: "Not found" }));
    });

    await new Promise((resolve) => mockAiServer.listen(0, resolve));
    const aiPort = mockAiServer.address().port;
    const prevAiUrl = process.env.AI_SERVICE_URL;
    process.env.AI_SERVICE_URL = `http://127.0.0.1:${aiPort}`;

    const realFetch = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
      const urlStr = String(url);
      if (urlStr.startsWith("https://api.github.com/")) {
        githubCalls.push({ method: init?.method || "GET", url: urlStr });
        const jsonResponse = (data, status = 200) =>
          new Response(JSON.stringify(data), {
            status,
            headers: { "Content-Type": "application/json" },
          });

        if (urlStr.includes("/branches/main")) {
          return jsonResponse({ commit: { sha: "basecommit123" } });
        }
        if (urlStr.includes("/git/trees/")) {
          return jsonResponse({
            truncated: false,
            tree: [
              { path: "src/index.js", type: "blob", size: 25, sha: "blobindex1" },
            ],
          });
        }
        if (urlStr.includes("/contents/src/index.js")) {
          return jsonResponse({
            name: "index.js",
            path: "src/index.js",
            size: existingAppContent.length,
            sha: "blobindex1",
            encoding: "base64",
            content: Buffer.from(existingAppContent, "utf8").toString("base64"),
          });
        }
        if (urlStr.includes("/contents/src/greet.js")) {
          return jsonResponse({ message: "Not Found" }, 404);
        }
        if (urlStr.endsWith("/git/ref/heads/main")) {
          return jsonResponse({ object: { sha: "basecommit123" } });
        }
        if (
          urlStr.includes("/git/ref/heads/autodev/") ||
          urlStr.includes("/git/refs/heads/autodev/")
        ) {
          if ((init?.method || "GET") === "PATCH") {
            return jsonResponse({ ref: "refs/heads/autodev/feat", object: { sha: "newcommit999" } });
          }
          return jsonResponse({ message: "Not Found" }, 404);
        }
        if (urlStr.endsWith("/git/refs") && init?.method === "POST") {
          return jsonResponse({ ref: "refs/heads/autodev/feat", object: { sha: "basecommit123" } }, 201);
        }
        if (urlStr.endsWith("/git/commits/basecommit123")) {
          return jsonResponse({ sha: "basecommit123", tree: { sha: "basetree123" } });
        }
        if (urlStr.endsWith("/git/blobs") && init?.method === "POST") {
          return jsonResponse({ sha: `blob-${Math.random().toString(36).slice(2, 7)}` }, 201);
        }
        if (urlStr.endsWith("/git/trees") && init?.method === "POST") {
          return jsonResponse({ sha: "newtree456" }, 201);
        }
        if (urlStr.endsWith("/git/commits") && init?.method === "POST") {
          return jsonResponse({
            sha: "newcommit999",
            html_url: "https://github.com/alice/demo/commit/newcommit999",
          }, 201);
        }
        if (urlStr.includes("/pulls?") && (init?.method || "GET") === "GET") {
          return jsonResponse([]);
        }
        if (urlStr.endsWith("/pulls") && init?.method === "POST") {
          return jsonResponse({
            number: 42,
            html_url: "https://github.com/alice/demo/pull/42",
          }, 201);
        }
      }
      return realFetch(url, init);
    };

    try {
      await mongoose.connection.db.dropDatabase();
      const env = getEnv();

      const user = await User.create({
        name: "Alice Developer",
        email: "alice-pipeline@example.com",
      });
      await GitHubConnection.create({
        userId: user._id,
        githubUserId: "999",
        username: "alice",
        encryptedAccessToken: encryptSecret("ghp_mocktoken1234567890", env.encryptionKey),
        tokenHint: "ghp_••••7890",
        status: "connected",
      });

      const repo = await Repository.create({
        userId: user._id,
        githubRepoId: "777",
        name: "demo",
        fullName: "alice/demo",
        owner: "alice",
        defaultBranch: "main",
        selectedBranch: "main",
        htmlUrl: "https://github.com/alice/demo",
        isConnected: true,
      });

      const task = await Task.create({
        userId: user._id,
        title: "Add greet helper",
        prompt: "Create src/greet.js and export it from src/index.js",
        maxRetries: 2,
      });

      const taskRepo = await TaskRepository.create({
        taskId: task._id,
        userId: user._id,
        repositoryId: repo._id,
        repoFullName: repo.fullName,
        baseBranch: "main",
        targetBranch: "autodev/add-greet",
        workingBranch: "autodev/add-greet",
      });

      const exec = await TaskExecution.create({
        taskId: task._id,
        taskRepositoryId: taskRepo._id,
        repositoryId: repo._id,
        userId: user._id,
        status: "queued",
        baseBranch: "main",
        proposedBranch: "autodev/add-greet",
        maxRetries: 2,
      });

      // Run autonomous 8-step agent pipeline
      const finishedExec = await executeAutonomousPipeline(exec._id);

      assert.equal(finishedExec.status, "awaiting_approval");
      assert.equal(finishedExec.attemptCount, 2); // Attempt 1 failed syntax, Attempt 2 succeeded!
      assert.equal(generateCalls, 2);

      const persistedExec = await TaskExecution.findById(exec._id).lean();
      assert.equal(persistedExec.liveActivity?.activeRole, "approval");
      assert.ok(persistedExec.liveActivity?.activeFiles?.includes("src/greet.js"));
      assert.ok(
        persistedExec.logs.some(
          (l) => Array.isArray(l.metadata?.filesWritten) && l.metadata.filesWritten.length > 0,
        ),
      );
      assert.ok(
        persistedExec.logs.some(
          (l) => Array.isArray(l.metadata?.checks) && l.metadata.checks.length > 0,
        ),
      );

      const [changes, reviews, tests] = await Promise.all([
        GeneratedChange.find({ executionId: exec._id }).sort({ attempt: 1 }).lean(),
        CodeReview.find({ executionId: exec._id }).sort({ attempt: 1 }).lean(),
        TestResult.find({ executionId: exec._id }).sort({ attempt: 1 }).lean(),
      ]);

      assert.equal(changes.length, 2);
      assert.equal(changes[1].isFinal, true);
      assert.equal(tests[0].passed, false); // Syntax error caught by isolated sandbox!
      assert.equal(tests[1].passed, true);
      assert.equal(reviews[1].verdict, "approved");

      // Protected branch safety guard blocks pushing straight to main without explicit authorization
      await assert.rejects(
        () =>
          approveAndDeliverExecution({
            userId: user._id,
            executionId: exec._id,
            deliveryInput: {
              mode: "branch_push",
              targetBranch: "main",
              allowMainPush: false,
            },
          }),
        /protected branch/i,
      );

      // Explicit user approval opens Draft PR on autodev/add-greet
      const delivered = await approveAndDeliverExecution({
        userId: user._id,
        executionId: exec._id,
        deliveryInput: {
          mode: "draft_pr",
          targetBranch: "autodev/add-greet",
          baseBranch: "main",
        },
      });

      assert.equal(delivered.execution.status, "succeeded");
      assert.equal(delivered.delivery.pullRequest.number, 42);
      assert.equal(
        delivered.delivery.pullRequest.url,
        "https://github.com/alice/demo/pull/42",
      );

      const updatedTask = await Task.findById(task._id).lean();
      assert.equal(updatedTask.status, "completed");

      await mongoose.connection.db.dropDatabase();
    } finally {
      globalThis.fetch = realFetch;
      process.env.AI_SERVICE_URL = prevAiUrl;
      mockAiServer.close();
      await disconnectDatabase();
    }
  },
);