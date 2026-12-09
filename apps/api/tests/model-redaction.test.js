import assert from "node:assert/strict";
import { test } from "node:test";
import { Project } from "../src/models/Project.js";
import { User } from "../src/models/User.js";

test("user and project JSON never expose stored credentials", () => {
  const user = new User({
    name: "Test User",
    email: "test@example.com",
    passwordHash: "password-hash",
    encryptedGithubToken: "encrypted-user-token",
  }).toJSON();
  const project = new Project({
    ownerId: "507f1f77bcf86cd799439011",
    projectName: "Example",
    repoOwner: "owner",
    repoName: "repo",
    encryptedGithubToken: "encrypted-project-token",
  }).toJSON();

  assert.equal("passwordHash" in user, false);
  assert.equal("encryptedGithubToken" in user, false);
  assert.equal("encryptedGithubToken" in project, false);
  assert.equal("_id" in project, false);
  assert.equal("__v" in project, false);
});
