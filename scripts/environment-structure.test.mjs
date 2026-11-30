import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const repoRoot = path.resolve(import.meta.dirname, "..");

test("root development scripts start fixed-port apps without env generation", () => {
  const packageJson = JSON.parse(
    fs.readFileSync(path.join(repoRoot, "package.json"), "utf8"),
  );

  assert.equal(packageJson.scripts.dev, "npm-run-all -p api:dev web:dev");
  assert.equal(packageJson.scripts["dev:http"], "npm-run-all -p api:serve web:dev");
  assert.equal(Object.hasOwn(packageJson.scripts, "dev:prepare"), false);
  assert.equal(
    fs.existsSync(path.join(repoRoot, "scripts/prepare-local-dev.mjs")),
    false,
  );
});

test("legacy Vite uses localhost with fixed web and API port defaults", () => {
  const source = fs.readFileSync(
    path.join(repoRoot, "apps/web/vite.config.js"),
    "utf8",
  );

  assert.match(source, /host:\s*["']localhost["']/);
  assert.match(source, /port:\s*3000/);
  assert.match(source, /http:\/\/localhost:5050/);
  assert.doesNotMatch(source, /127\.0\.0\.1|5173/);
  assert.doesNotMatch(source, /VITE_WEB_PORT|VITE_API_PORT/);
});

test("new client keeps port 5000 and binds to localhost", () => {
  const source = fs.readFileSync(
    path.join(repoRoot, "apps/client/vite.config.js"),
    "utf8",
  );

  assert.match(source, /host:\s*["']localhost["']/);
  assert.match(source, /port:\s*5000/);
  assert.doesNotMatch(source, /127\.0\.0\.1|0\.0\.0\.0/);
});

test("real environment files are ignored and examples are trackable", () => {
  for (const app of ["api", "web", "client"]) {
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
