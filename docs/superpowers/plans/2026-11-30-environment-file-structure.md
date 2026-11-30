# Environment File Structure Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove root and `.env.local` configuration layering and establish one `.env` plus one tracked `.env.example` per ParaMetrics application.

**Architecture:** Backend runtime configuration resolves only `apps/api/.env` when the process environment does not already provide a value. Frontends use app-local Vite files and fixed development ports. A one-time value-safe migration preserves app configuration before exact ignored files are removed.

**Tech Stack:** Node.js ESM, dotenv, Vite, npm workspaces, Node test runner.

**Spec:** `docs/superpowers/specs/2026-11-30-environment-file-structure-design.md`

## Global Constraints

- Preserve all existing staged and unstaged scheduling changes.
- Never print or commit environment values or secrets.
- Fixed localhost ports are API `5050`, legacy web `3000`, and new client `5000`.
- Production-injected environment variables take precedence over `.env` files.
- Do not commit or push automatically.

## Review Focus

- API started from the repository root still loads `apps/api/.env`, never root `.env`.
- API started from `apps/api` behaves identically.
- Workers, scheduler, seeds, migrations, and administrative scripts use the same API environment source.
- `.env.example` files remain trackable while real `.env` and backup variants stay ignored.
- Removing generated local files does not leave legacy Vite pointing at a dynamic or stale port.

---

### Task 1: Deterministic API Environment Loading

**Files:**
- Modify: `apps/api/src/startup/env.js`
- Modify: `apps/api/src/lib/mongo.js`
- Modify: API scripts/services that import `dotenv/config`
- Create: `apps/api/src/startup/env.test.js`

**Interfaces:**
- Produces: one API environment resolution contract: injected process values first, then `apps/api/.env`.

- [ ] Write a failing test asserting the API candidate list contains only `apps/api/.env` and is independent of `cwd`.
- [ ] Run `node --test src/startup/env.test.js` and verify the old root/local candidates fail the assertion.
- [ ] Export a side-effect-free candidate resolver and make startup loading use only the API file.
- [ ] Replace remaining API `dotenv/config` entry points with the shared startup loader and make Mongo fallback resolve the exact API file.
- [ ] Run the focused environment and affected configuration tests.

### Task 2: Fixed-Port Development Startup

**Files:**
- Modify: `package.json`
- Modify: `apps/web/vite.config.js`
- Delete: `scripts/prepare-local-dev.mjs`
- Modify: `docs/runtime/processes.md`

**Interfaces:**
- Consumes: API `PORT=5050` and legacy web `3000` defaults.
- Produces: root `npm run dev` without environment-file generation.

- [ ] Add a focused static/startup test for root scripts and legacy Vite fixed defaults.
- [ ] Verify it fails while `dev:prepare` and generated local configuration remain.
- [ ] Remove `dev:prepare` from root startup, delete the generator, and simplify Vite to fixed defaults with app-env override only for the API base URL.
- [ ] Update runtime documentation to remove generated-file instructions.
- [ ] Run focused startup tests and syntax checks.

### Task 3: Environment Examples and Ignore Rules

**Files:**
- Modify: `.gitignore`
- Create: `apps/api/.env.example`
- Create: `apps/web/.env.example`
- Modify: `apps/client/.env.example` only if its existing safe contract is incomplete.

**Interfaces:**
- Produces: trackable safe templates for every deployable application.

- [ ] Add a focused ignore-rule verification that examples are not ignored while real and backup environment files are ignored.
- [ ] Update ignore exceptions after all broad environment patterns.
- [ ] Create safe app-owned examples from variables actually consumed by each application.
- [ ] Run `git check-ignore` assertions and verify no example contains a populated secret.

### Task 4: Safe Local Migration and Cleanup

**Files:**
- Update locally, ignored: `apps/api/.env`, `apps/web/.env`, `apps/client/.env`
- Delete locally, ignored: `.env`, `apps/api/.env.local`, `apps/web/.env.local`

**Interfaces:**
- Consumes: exact current key/value files without logging values.
- Produces: one local `.env` per app and no root/local overlays.

- [ ] Compare key ownership without printing values; preserve existing app values and migrate only missing API-owned root keys.
- [ ] Set fixed non-secret local port/origin values in the app-owned files.
- [ ] Verify resolved required keys using boolean presence checks only.
- [ ] Delete only the three exact obsolete files after migration succeeds.
- [ ] Run focused API environment tests, frontend config checks, and `git diff --check`; report ignored-file deletion and recovery limitations.
