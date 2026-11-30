import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const repoRoot = path.resolve(import.meta.dirname, "..");
const apps = ["api", "web", "client"];

function readJson(relativePath) {
  return JSON.parse(fs.readFileSync(path.join(repoRoot, relativePath), "utf8"));
}

test("each application owns its install without a root npm workspace", () => {
  assert.equal(fs.existsSync(path.join(repoRoot, "package.json")), false);
  assert.equal(fs.existsSync(path.join(repoRoot, "package-lock.json")), false);

  for (const app of apps) {
    const manifest = readJson(`apps/${app}/package.json`);
    const lock = readJson(`apps/${app}/package-lock.json`);

    assert.equal(lock.packages[""].name, manifest.name);
    assert.equal(lock.packages[""].version, manifest.version);
    assert.equal(Object.hasOwn(lock.packages[""], "workspaces"), false);
  }
});

test("API development command owns all backend roles", () => {
  const manifest = readJson("apps/api/package.json");

  assert.equal(manifest.scripts["dev:api"], "node src/server.js");
  assert.equal(manifest.scripts["dev:workers"], "node src/workers/index.js");
  assert.equal(manifest.scripts["dev:scheduler"], "node src/jobs/scheduler.js");
  assert.equal(manifest.scripts.dev, "npm-run-all -p dev:api dev:workers dev:scheduler");
  assert.equal(manifest.devDependencies["npm-run-all"], "^4.1.5");
});

test("legacy web owns its jsdom test environment", () => {
  const manifest = readJson("apps/web/package.json");
  assert.equal(manifest.devDependencies.jsdom, "^29.1.1");
});

test("fixed development ports remain application-owned", () => {
  const legacyVite = fs.readFileSync(path.join(repoRoot, "apps/web/vite.config.js"), "utf8");
  const clientVite = fs.readFileSync(path.join(repoRoot, "apps/client/vite.config.js"), "utf8");

  assert.match(legacyVite, /port:\s*3000/);
  assert.match(legacyVite, /http:\/\/localhost:5050/);
  assert.match(clientVite, /port:\s*5000/);
});

test("real environment files are ignored and examples are trackable", () => {
  for (const app of apps) {
    const realFile = `apps/${app}/.env`;
    const exampleFile = `apps/${app}/.env.example`;
    const realResult = spawnSync("git", ["check-ignore", "-q", realFile], {
      cwd: repoRoot,
    });
    const exampleResult = spawnSync("git", ["check-ignore", "-q", exampleFile], {
      cwd: repoRoot,
    });

    assert.equal(realResult.status, 0, `${realFile} must stay ignored`);
    assert.notEqual(exampleResult.status, 0, `${exampleFile} must be trackable`);
    assert.equal(fs.existsSync(path.join(repoRoot, exampleFile)), true);
  }
});
