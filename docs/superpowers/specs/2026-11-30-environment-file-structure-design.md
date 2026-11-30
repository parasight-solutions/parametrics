# Environment File Structure Design

ParaMetrics will use application-owned environment configuration rather than a root environment file. The API, legacy web frontend, and new client each own one ignored `.env` and one tracked `.env.example`. `.env.local` layering and generated environment files are removed.

Local development uses `localhost` consistently with fixed ports: API `5050`, legacy web `3000`, and new client `5000`. API processes and scripts load only `apps/api/.env` when values were not already injected by the operating environment. Frontends use their own Vite `.env` files. Production-injected environment variables continue to take precedence over files.

The cleanup must preserve existing uncommitted scheduling work and must not expose environment values. Before deleting the ignored root or local files, missing root API keys are safely migrated into `apps/api/.env`, existing app-owned values win, generated local-only port values are replaced by fixed configuration, and only the exact verified files are removed.

The root `.gitignore` continues ignoring real environment files and backups but explicitly permits `.env.example` at any depth. Example files contain names and safe placeholders only. Each application owns its `package.json` and `package-lock.json`; there is no root npm workspace or root runtime command. Runtime documentation describes the fixed-port, application-local workflow.

## Approaches

- Selected: fixed ports and one environment pair per deployable application. This is the simplest structure and removes generated layering.
- Selected: independently installable API and frontends with application-local manifests, lockfiles, dependencies, and development commands.
- Rejected: retain dynamic ports and `.env.local`. This conflicts with the requested single source of truth.
- Rejected: one root environment pair for the entire monorepo. This mixes backend secrets with frontend build configuration and makes deployment ownership unclear.
