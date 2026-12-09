import { Router } from "express";
import {
  bulkSelectRepositories,
  connectToken,
  disconnectGitHub,
  getBranches,
  getCommits,
  getContents,
  getGitHubStatus,
  getRepositoryDetails,
  getTree,
  listRepositories,
  syncRepositories,
  updateRepository,
} from "../controllers/github.controller.js";
import { requireAuth } from "../middleware/auth.middleware.js";

export const githubRouter = Router();
githubRouter.use(requireAuth);
githubRouter.get("/status", getGitHubStatus);
githubRouter.post("/connect-token", connectToken);
githubRouter.delete("/disconnect", disconnectGitHub);

export const repositoriesRouter = Router();
repositoriesRouter.use(requireAuth);
repositoriesRouter.get("/", listRepositories);
repositoriesRouter.post("/sync", syncRepositories);
repositoriesRouter.post("/bulk-select", bulkSelectRepositories);
repositoriesRouter.get("/:id", getRepositoryDetails);
repositoriesRouter.patch("/:id", updateRepository);
repositoriesRouter.get("/:id/branches", getBranches);
repositoriesRouter.get("/:id/tree", getTree);
repositoriesRouter.get("/:id/contents", getContents);
repositoriesRouter.get("/:id/commits", getCommits);
