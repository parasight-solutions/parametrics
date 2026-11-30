import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";

import { getApiEnvCandidates } from "./envPaths.js";

test("API environment candidates contain only apps/api/.env", () => {
  const repoRoot = path.resolve("C:/workspace/parametrics");

  assert.deepEqual(getApiEnvCandidates(repoRoot), [
    path.join(repoRoot, "apps/api/.env"),
  ]);
});

test("API environment candidates do not depend on process cwd", () => {
  const repoRoot = path.resolve("C:/workspace/parametrics");
  const originalCwd = process.cwd();

  try {
    process.chdir(path.parse(originalCwd).root);
    assert.deepEqual(getApiEnvCandidates(repoRoot), [
      path.join(repoRoot, "apps/api/.env"),
    ]);
  } finally {
    process.chdir(originalCwd);
  }
});
