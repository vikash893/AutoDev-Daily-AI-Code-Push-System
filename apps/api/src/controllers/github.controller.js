import { GitHubConnection, Repository } from "../models/index.js";
import { logActivity } from "../services/audit.service.js";
import { invalidateUserCaches } from "../services/cache.service.js";
import {
  generateRepositoryBacklog,
  getRepositoryBacklog,
  saveRepositoryBacklog,
} from "../services/backlog.service.js";
import {
  connectGitHubWithToken,
  disconnectGitHubAccount,
  getOwnedRepository,
  getRepositoryFileContent,
  getRepositoryTree,
  listRepositoryBranches,
  listRepositoryCommits,
  syncUserRepositories,
} from "../services/github.service.js";
import {
  buildPaginationMeta,
  parsePaginationParams,
} from "../utils/pagination.js";
import {
  bulkSelectRepositoriesSchema,
  connectGitHubTokenSchema,
  updateRepositorySchema,
} from "../validators/api.validators.js";

export async function getGitHubStatus(req, res, next) {
  try {
    const connection = await GitHubConnection.findOne({
      userId: req.user._id,
    }).lean();
    res.json({
      connected: Boolean(connection && connection.status === "connected"),
      connection: connection
        ? {
            status: connection.status,
            username: connection.username,
            displayName: connection.displayName,
            avatarUrl: connection.avatarUrl,
            profileUrl: connection.profileUrl,
            tokenHint: connection.tokenHint,
            scopes: connection.scopes,
            authMethod: connection.authMethod,
            lastSyncedAt: connection.lastSyncedAt,
          }
        : null,
    });
  } catch (error) {
    next(error);
  }
}

export async function connectToken(req, res, next) {
  try {
    const input = connectGitHubTokenSchema.parse(req.body);
    const result = await connectGitHubWithToken({
      userId: req.user._id,
      accessToken: input.accessToken,
      ipAddress: req.ip,
    });
    await invalidateUserCaches(req.user._id);
    res.json(result);
  } catch (error) {
    next(error);
  }
}

export async function disconnectGitHub(req, res, next) {
  try {
    const result = await disconnectGitHubAccount({
      userId: req.user._id,
      ipAddress: req.ip,
    });
    await invalidateUserCaches(req.user._id);
    res.json(result);
  } catch (error) {
    next(error);
  }
}

export async function syncRepositories(req, res, next) {
  try {
    const repositories = await syncUserRepositories(req.user._id);
    await logActivity({
      userId: req.user._id,
      action: "REPOSITORIES_SYNCED",
      category: "repository",
      description: `Synced ${repositories.length} GitHub repositories`,
      ipAddress: req.ip,
    });
    await invalidateUserCaches(req.user._id);
    res.json({ repositories, count: repositories.length });
  } catch (error) {
    next(error);
  }
}

export async function listRepositories(req, res, next) {
  try {
    const {
      q = "",
      language = "",
      visibility = "",
      connected = "",
      selected = "",
    } = req.query;

    const { page, limit, skip, fetchAll } = parsePaginationParams(req.query, {
      defaultPage: 1,
      defaultLimit: 15,
      maxLimit: 100,
    });

    const filter = { userId: req.user._id };
    if (q) {
      const escaped = String(q).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      filter.$or = [
        { name: { $regex: escaped, $options: "i" } },
        { fullName: { $regex: escaped, $options: "i" } },
        { description: { $regex: escaped, $options: "i" } },
        { owner: { $regex: escaped, $options: "i" } },
      ];
    }
    if (language && language !== "all") {
      filter.language = language;
    }
    if (visibility === "public" || visibility === "private") {
      filter.visibility = visibility;
    }
    if (connected === "true") filter.isConnected = true;
    if (connected === "false") filter.isConnected = false;
    if (selected === "true") filter.isSelected = true;
    if (selected === "false") filter.isSelected = false;

    const repoQuery = Repository.find(filter).sort({
      isSelected: -1,
      isConnected: -1,
      repoUpdatedAt: -1,
    });
    if (!fetchAll) {
      repoQuery.skip(skip).limit(limit);
    } else {
      repoQuery.limit(100);
    }

    const [repositories, totalItems, allUserRepos] = await Promise.all([
      repoQuery.lean(),
      Repository.countDocuments(filter),
      Repository.find({ userId: req.user._id })
        .select("language isConnected isSelected visibility")
        .lean(),
    ]);

    const languages = [
      ...new Set(allUserRepos.map((r) => r.language).filter(Boolean)),
    ].sort();

    res.json({
      repositories: repositories.map((r) => ({ ...r, id: String(r._id) })),
      languages,
      pagination: buildPaginationMeta({
        page,
        limit: fetchAll ? Math.max(1, totalItems) : limit,
        totalItems,
      }),
      summary: {
        total: allUserRepos.length,
        connected: allUserRepos.filter((r) => r.isConnected).length,
        selected: allUserRepos.filter((r) => r.isSelected).length,
        privateCount: allUserRepos.filter((r) => r.visibility === "private")
          .length,
      },
    });
  } catch (error) {
    next(error);
  }
}

export async function bulkSelectRepositories(req, res, next) {
  try {
    const input = bulkSelectRepositoriesSchema.parse(req.body);
    if (input.replaceSelection) {
      await Repository.updateMany(
        { userId: req.user._id },
        { $set: { isSelected: false } },
      );
    }
    if (input.repositoryIds.length) {
      await Repository.updateMany(
        { _id: { $in: input.repositoryIds }, userId: req.user._id },
        {
          $set: {
            isSelected: input.isSelected,
            ...(input.isSelected ? { isConnected: true } : {}),
          },
        },
      );
    }
    const selectedCount = await Repository.countDocuments({
      userId: req.user._id,
      isSelected: true,
    });
    await invalidateUserCaches(req.user._id);
    res.json({ updated: true, selectedCount });
  } catch (error) {
    next(error);
  }
}

export async function getRepositoryDetails(req, res, next) {
  try {
    const repo = await getOwnedRepository(req.user._id, req.params.id);
    res.json({ repository: { ...repo.toObject(), id: String(repo._id) } });
  } catch (error) {
    next(error);
  }
}

export async function updateRepository(req, res, next) {
  try {
    const input = updateRepositorySchema.parse(req.body);
    const repo = await getOwnedRepository(req.user._id, req.params.id);

    if (input.isConnected !== undefined) {
      repo.isConnected = input.isConnected;
      repo.active = input.isConnected;
      if (!input.isConnected) repo.isSelected = false;
    }
    if (input.isSelected !== undefined) {
      repo.isSelected = input.isSelected;
      if (input.isSelected) {
        repo.isConnected = true;
        repo.active = true;
      }
    }
    if (input.selectedBranch !== undefined) {
      repo.selectedBranch = input.selectedBranch;
    }
    if (input.checks !== undefined) {
      repo.checks = { ...repo.checks, ...input.checks };
    }
    await repo.save();
    await invalidateUserCaches(req.user._id);

    res.json({ repository: { ...repo.toObject(), id: String(repo._id) } });
  } catch (error) {
    next(error);
  }
}

export async function getBranches(req, res, next) {
  try {
    const branches = await listRepositoryBranches(req.user._id, req.params.id);
    res.json({ branches });
  } catch (error) {
    next(error);
  }
}

export async function getTree(req, res, next) {
  try {
    const branch = req.query.branch ? String(req.query.branch) : undefined;
    const tree = await getRepositoryTree(req.user._id, req.params.id, branch);
    res.json(tree);
  } catch (error) {
    next(error);
  }
}

export async function getContents(req, res, next) {
  try {
    const filePath = String(req.query.path || "");
    const ref = req.query.ref ? String(req.query.ref) : undefined;
    const contents = await getRepositoryFileContent(
      req.user._id,
      req.params.id,
      filePath,
      ref,
    );
    res.json(contents);
  } catch (error) {
    next(error);
  }
}

export async function getCommits(req, res, next) {
  try {
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const perPage = Math.min(
      50,
      Math.max(1, Number.parseInt(req.query.perPage, 10) || 20),
    );
    const commits = await listRepositoryCommits(req.user._id, req.params.id, {
      branch: req.query.branch ? String(req.query.branch) : undefined,
      path: req.query.path ? String(req.query.path) : undefined,
      page,
      perPage,
    });
    res.json({
      commits,
      pagination: {
        page,
        perPage,
        hasNextPage: commits.length === perPage,
        hasPrevPage: page > 1,
      },
    });
  } catch (error) {
    next(error);
  }
}

export async function getBacklog(req, res, next) {
  try {
    const branch = req.query.branch ? String(req.query.branch) : undefined;
    const result = await getRepositoryBacklog(
      req.user._id,
      req.params.id,
      branch,
    );
    res.json(result);
  } catch (error) {
    next(error);
  }
}

export async function saveBacklog(req, res, next) {
  try {
    const {
      backlog,
      branch,
      commitToGitHub = false,
      targetBranch = "",
      commitMessage,
    } = req.body || {};
    const result = await saveRepositoryBacklog({
      userId: req.user._id,
      repositoryId: req.params.id,
      backlog,
      branch,
      commitToGitHub: Boolean(commitToGitHub),
      targetBranch: String(targetBranch || ""),
      commitMessage: commitMessage ? String(commitMessage) : undefined,
      ipAddress: req.ip,
    });
    res.json(result);
  } catch (error) {
    next(error);
  }
}

export async function generateBacklog(req, res, next) {
  try {
    const { description = "", branch, maxTasks = 6 } = req.body || {};
    if (String(description).trim().length < 10) {
      return res.status(400).json({
        error: "VALIDATION_ERROR",
        message: "Provide at least 10 characters describing the project goals",
      });
    }
    const result = await generateRepositoryBacklog({
      userId: req.user._id,
      repositoryId: req.params.id,
      description: String(description).trim(),
      branch: branch ? String(branch) : undefined,
      maxTasks: Math.min(20, Math.max(1, Number(maxTasks) || 6)),
    });
    return res.json(result);
  } catch (error) {
    return next(error);
  }
}

export async function pauseRepository(req, res, next) {
  try {
    const repo = await getOwnedRepository(req.user._id, req.params.id);
    repo.active = false;
    await repo.save();
    await invalidateUserCaches(req.user._id);
    await logActivity({
      userId: req.user._id,
      action: "REPOSITORY_PAUSED",
      category: "security",
      entityType: "repository",
      entityId: repo._id,
      description: `Paused autonomous runs for ${repo.fullName}`,
      ipAddress: req.ip,
    });
    res.json({ repository: { ...repo.toObject(), id: String(repo._id) } });
  } catch (error) {
    next(error);
  }
}

export async function resumeRepository(req, res, next) {
  try {
    const repo = await getOwnedRepository(req.user._id, req.params.id);
    repo.active = true;
    await repo.save();
    await invalidateUserCaches(req.user._id);
    await logActivity({
      userId: req.user._id,
      action: "REPOSITORY_RESUMED",
      category: "security",
      entityType: "repository",
      entityId: repo._id,
      description: `Resumed autonomous runs for ${repo.fullName}`,
      ipAddress: req.ip,
    });
    res.json({ repository: { ...repo.toObject(), id: String(repo._id) } });
  } catch (error) {
    next(error);
  }
}
