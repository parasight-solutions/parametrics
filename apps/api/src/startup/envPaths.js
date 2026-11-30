import path from "node:path";
import { fileURLToPath } from "node:url";

export function resolveRepoRoot(moduleUrl = import.meta.url) {
  const moduleDirectory = path.dirname(fileURLToPath(moduleUrl));
  return path.resolve(moduleDirectory, "../../../../");
}

export function getApiEnvCandidates(repoRoot = resolveRepoRoot()) {
  return [path.join(repoRoot, "apps/api/.env")];
}
