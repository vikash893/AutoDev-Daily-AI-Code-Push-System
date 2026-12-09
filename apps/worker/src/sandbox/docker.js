import { execa } from "execa";
import Docker from "dockerode";

export async function assertDockerAvailable(options = {}) {
  const result = await execa(
    options.binary || "docker",
    ["info", "--format", "{{.ServerVersion}}"],
    { timeout: options.timeoutMs || 10000 },
  );
  if (!result.stdout.trim())
    throw new Error("Docker daemon returned no server version");
  return result.stdout.trim();
}

export async function assertSandboxImageAvailable(docker, imageName) {
  try {
    await docker.getImage(imageName).inspect();
  } catch (error) {
    if (error.statusCode === 404) {
      throw new Error(
        `Sandbox image ${imageName} is missing; pull it or build infrastructure/docker/sandbox.Dockerfile`,
      );
    }
    throw error;
  }
}

export function createDockerClient(options = {}) {
  return options.client || new Docker(options.dockerOptions);
}
