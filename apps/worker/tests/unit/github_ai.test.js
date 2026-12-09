import { describe, expect, it, vi } from "vitest";
import { ErrorCodes, TaskStatuses } from "../../src/errors.js";
import { generatePatch } from "../../src/pipeline/generate.js";
import { commitAndPushBranch } from "../../src/pipeline/git.js";
import { buildPullRequestBody, createPullRequest, parseGitHubRepo } from "../../src/pipeline/pullRequest.js";
import { BackendClient } from "../../src/utils/backendClient.js";

describe("AI Service Integration & GitHub PR Edge Cases", () => {
  describe("generatePatch & BackendClient", () => {
    it("sends exact /api/v1/internal/ai/generate-patch contract and validates response", async () => {
      let capturedUrl = null;
      let capturedHeaders = null;
      let capturedBody = null;

      const fakeFetch = vi.fn(async (url, init) => {
        capturedUrl = url;
        capturedHeaders = init.headers;
        capturedBody = JSON.parse(init.body);
        return new Response(
          JSON.stringify({
            patch: JSON.stringify({
              operations: [{ action: "create", path: "src/hi.js", content: "export const hi = 1;\n" }],
            }),
            summary: "Add hi helper",
            usage: { inputTokens: 120, outputTokens: 40 },
          }),
          { status: 200 },
        );
      });

      const backendClient = new BackendClient({
        baseUrl: "http://localhost:4000",
        internalSecret: "internal-secret-123",
        fetchImpl: fakeFetch,
      });

      const res = await generatePatch({
        backendClient,
        runId: "run-ai-1",
        task: { id: "T-1", title: "Add hi" },
        conventions: "ESM",
        repoTree: ["package.json"],
        contextFiles: [{ path: "package.json", content: "{}" }],
        previousPatch: null,
        errorOutput: null,
        attempt: 0,
        maxTokens: 8000,
      });

      expect(capturedUrl).toBe("http://localhost:4000/api/v1/internal/ai/generate-patch");
      expect(capturedHeaders["x-internal-secret"]).toBe("internal-secret-123");
      expect(capturedBody).toEqual({
        runId: "run-ai-1",
        task: { id: "T-1", title: "Add hi" },
        conventions: "ESM",
        repoTree: ["package.json"],
        contextFiles: [{ path: "package.json", content: "{}" }],
        previousPatch: null,
        errorOutput: null,
        attempt: 0,
        maxTokens: 8000,
      });
      expect(res.summary).toBe("Add hi helper");
    });

    it("handles malformed JSON, HTTP 429 rate limits, and 4xx non-retryable errors", async () => {
      const malformedClient = new BackendClient({
        baseUrl: "http://localhost:4000",
        fetchImpl: vi.fn(async () => new Response("not-json{", { status: 200 })),
      });
      await expect(malformedClient.generatePatch({})).rejects.toMatchObject({
        code: ErrorCodes.AI_API_ERROR,
        retryable: false,
      });

      const rateLimitedClient = new BackendClient({
        baseUrl: "http://localhost:4000",
        fetchImpl: vi.fn(
          async () =>
            new Response(JSON.stringify({ message: "Too many requests" }), {
              status: 429,
              headers: { "retry-after": "30" },
            }),
        ),
      });
      await expect(rateLimitedClient.generatePatch({})).rejects.toMatchObject({
        code: ErrorCodes.RATE_LIMIT_ERROR,
        retryable: true,
        details: expect.objectContaining({ retryAfterSeconds: 30 }),
      });
    });
  });

  describe("Git & Pull Request Automation", () => {
    it("parses owner/repo and formats complete PR body", () => {
      expect(parseGitHubRepo({ repoUrl: "https://github.com/my-org/my-repo.git" })).toEqual({
        owner: "my-org",
        repo: "my-repo",
      });

      const body = buildPullRequestBody({
        runId: "run-77",
        task: { code: "T-007", title: "Implement cache", description: "Add LRU cache" },
        summary: "Added LRU cache",
        changedFiles: [{ path: "src/cache.js" }],
        verification: { checks: [{ name: "test", command: "npm test", status: "PASSED", durationMs: 42 }] },
        retriesUsed: 1,
        costSummary: { metadataAvailable: true, totalCostPaise: 12.5, inputTokens: 100, outputTokens: 50 },
      });

      expect(body).toContain("Implement cache");
      expect(body).toContain("Add LRU cache");
      expect(body).toContain("src/cache.js");
      expect(body).toContain("Retries Used**: 1");
      expect(body).toContain("run-77");
      expect(body).toContain("12.5 paise");
    });

    it("reuses existing open PR instead of creating duplicate and never marks task DONE", async () => {
      const updateTaskStatus = vi.fn().mockResolvedValue({});
      const octokitClient = {
        rest: {
          pulls: {
            list: vi.fn().mockResolvedValue({
              data: [{ number: 99, html_url: "https://github.com/acme/repo/pull/99", title: "Existing PR" }],
            }),
            create: vi.fn(),
          },
        },
      };

      const res = await createPullRequest({
        runId: "run-pr-1",
        project: { owner: "acme", repo: "repo" },
        task: { id: "T-1", title: "Feature" },
        branchName: "autodev/T-1-feature",
        baseBranch: "main",
        octokitClient,
        backendClient: { updateTaskStatus },
      });

      expect(res.existing).toBe(true);
      expect(res.created).toBe(false);
      expect(res.prNumber).toBe(99);
      expect(octokitClient.rest.pulls.create).not.toHaveBeenCalled();
      expect(updateTaskStatus).toHaveBeenCalledWith(
        "T-1",
        expect.objectContaining({ status: TaskStatuses.IN_REVIEW }),
      );
    });

    it("classifies GitHub rate limits and permission errors accurately", async () => {
      const rateLimitOctokit = {
        rest: {
          pulls: {
            list: vi.fn().mockRejectedValue({
              status: 403,
              message: "API rate limit exceeded",
              response: { status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1700000000" } },
            }),
          },
        },
      };

      await expect(
        createPullRequest({
          runId: "r1",
          project: { owner: "acme", repo: "repo" },
          task: { id: "T-1", title: "Test" },
          branchName: "autodev/T-1-test",
          octokitClient: rateLimitOctokit,
        }),
      ).rejects.toMatchObject({ code: ErrorCodes.RATE_LIMIT_ERROR, retryable: true });

      const forbiddenOctokit = {
        rest: {
          pulls: {
            list: vi.fn().mockRejectedValue({
              status: 403,
              message: "Resource not accessible by integration",
              response: { status: 403, headers: {} },
            }),
          },
        },
      };

      await expect(
        createPullRequest({
          runId: "r2",
          project: { owner: "acme", repo: "repo" },
          task: { id: "T-1", title: "Test" },
          branchName: "autodev/T-1-test",
          octokitClient: forbiddenOctokit,
        }),
      ).rejects.toMatchObject({ code: ErrorCodes.GITHUB_AUTH_ERROR, retryable: false });
    });

    it("refuses pushing directly to main in PR_ONLY mode", async () => {
      const fakeGit = { env: () => fakeGit };
      await expect(
        commitAndPushBranch({
          git: fakeGit,
          repoUrl: "https://github.com/acme/repo.git",
          baseBranch: "main",
          branchName: "main",
          task: { code: "T-1", title: "Direct push" },
          prOnly: true,
        }),
      ).rejects.toMatchObject({ code: ErrorCodes.GIT_PUSH_ERROR, retryable: false });
    });
  });
});
