# Isolate Node Applications Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make `apps/api`, `apps/web`, and `apps/client` independently installable and runnable without a root npm workspace.

**Architecture:** Each application owns its manifest, lockfile, dependencies, and development commands. The API's `npm run dev` remains the single local command that runs its HTTP server, workers, and scheduler concurrently; repository-wide structural tests live under `tests`, while API operational scripts live under `apps/api/src/scripts`.

**Tech Stack:** npm, Node.js 20+, npm-run-all, Vite, Vitest, Node test runner

**Spec:** User-approved conversation scope on 2026-11-30.

## Global Constraints

- Preserve all existing application behavior and local changes.
- Do not commit, push, merge, or deploy.
- Do not depend on a root `package.json`, root `package-lock.json`, or npm workspace hoisting.
- Keep application ports unchanged: API `5050`, legacy web `3000`, new client `5000`.

## Review Focus

- A clean API install must provide `npm-run-all` locally and `npm run dev` must address server, worker, and scheduler commands.
- Legacy web tests using the jsdom environment must resolve `jsdom` from `apps/web`.
- Each application lockfile must be rooted at its own manifest with no workspace links.
- Docker and documentation must not call removed root npm scripts.
- Repository structural tests must run without a root npm package.

---

### Task 1: Define the isolated repository contract

**Files:**
- Move: `scripts/environment-structure.test.mjs` to `tests/environment-structure.test.mjs`
- Modify: `tests/environment-structure.test.mjs`

**Interfaces:**
- Consumes: application package manifests and filesystem structure.
- Produces: executable assertions for independent manifests, lockfiles, scripts, and dependency ownership.

- [ ] Write assertions that reject root npm files and require an application lockfile beside every application manifest.
- [ ] Assert API `dev` runs its three roles and legacy web declares `jsdom`.
- [ ] Run the test and confirm it fails against the current workspace structure.

### Task 2: Move ownership and isolate manifests

**Files:**
- Modify: `apps/web/package.json`
- Move: `scripts/requeue_due_posts.mjs` to `apps/api/src/scripts/requeue_due_posts.mjs`
- Modify: `apps/api/package.json`
- Delete: `package.json`
- Delete: `package-lock.json`

**Interfaces:**
- Consumes: npm application manifests.
- Produces: self-contained application commands and dependencies.

- [ ] Add `jsdom` to legacy web development dependencies.
- [ ] Expose the relocated requeue utility through an API package script.
- [ ] Remove root orchestration files after application ownership is complete.
- [ ] Run the structural test and confirm only missing lockfile assertions remain.

### Task 3: Generate independent dependency locks

**Files:**
- Create: `apps/api/package-lock.json`
- Create: `apps/web/package-lock.json`
- Verify/update: `apps/client/package-lock.json`

**Interfaces:**
- Consumes: each application's package manifest.
- Produces: three lockfiles with no workspace coupling.

- [ ] Generate each lockfile from its application directory.
- [ ] Verify every lockfile's root package matches its neighboring manifest.
- [ ] Run the structural test and confirm it passes.

### Task 4: Update documentation and verify applications

**Files:**
- Modify: `docs/runtime/processes.md`
- Modify: environment structure specification and tests as required.

**Interfaces:**
- Consumes: final isolated commands.
- Produces: accurate local setup and verification instructions.

- [ ] Document `npm install` and `npm run dev` from each application directory.
- [ ] Run API tests, legacy web tests/lint/build, new client tests/lint/build, and `git diff --check` from application directories.
- [ ] Report any pre-existing warnings or limitations without hiding failures.
