# ParaMetrics

ParaMetrics is a JavaScript application for managing Google Business Profile locations, posts, reviews, reports, and scheduled background work.

## Project structure

Each application is installed and run independently. There is no root npm workspace or root `npm run dev` command.

```text
apps/
├── api/       Express API, workers, and scheduler
└── client/    New frontend
```

Each application owns its own `package.json`, `package-lock.json`, `node_modules`, `.env`, and `.env.example`.

## Prerequisites

- Node.js 20 or newer
- npm
- MongoDB
- Redis
- Docker Compose, if MongoDB and Redis are run through the provided containers

## Start local infrastructure

From the repository root:

```bash
docker compose up -d mongo redis
```

MongoDB runs on `localhost:27017` and Redis runs on `localhost:6379` with the current development Compose configuration.

## Configure environment files

Create one environment file inside each application that you want to run:

```bash
cp apps/api/.env.example apps/api/.env
cp apps/client/.env.example apps/client/.env
```

PowerShell equivalent:

```powershell
Copy-Item apps/api/.env.example apps/api/.env
Copy-Item apps/client/.env.example apps/client/.env
```

Fill in the required API secrets and provider credentials in `apps/api/.env`. Never commit real `.env` files.

### Account photos in production

Set `USER_AVATAR_DIR` to an absolute, writable directory that survives redeployments and is shared by every HTTP API instance. Keep it separate from the GBP post upload directory. Set `USER_AVATAR_PUBLIC_BASE_URL` to a public HTTPS URL ending in `/avatars` and route it to the API. Keep the public URL stable because saved photo references use it. The API verifies directory access at startup. Local development uses `apps/api/avatars` when started from the API directory.

On MilesWeb, verify persistent storage, HTTPS routing and installation of Sharp's native dependencies before deploying. Deploy matching versions to all HTTP API instances before exposing Change Password. Older API instances do not enforce password-change session invalidation.

## Run the API, workers, and scheduler

Open a terminal in the API directory:

```bash
cd apps/api
npm install
npm run dev
```

`npm run dev` starts all three backend roles in parallel:

- API server on `http://localhost:5050`
- BullMQ workers
- Scheduler

The health endpoint is available at `http://localhost:5050/api/v1/health`.

To run backend roles individually:

```bash
npm run dev:api
npm run dev:workers
npm run dev:scheduler
```

For production-style process management, use `npm start`, `npm run start:workers`, and `npm run start:scheduler` as separate processes.

Date-bounded recurrence uses these same processes. The scheduler discovers slots and the workers generate or publish posts, so running the HTTP API alone serves the schedule preview but does not process it. Run matching API, scheduler, and worker versions before enabling dated recurrence rules.

## Run the new frontend

Open another terminal:

```bash
cd apps/client
npm install
npm run dev
```

The new frontend runs at `http://localhost:5000`.

## Verification commands

Run commands from the application they belong to:

```bash
cd apps/api
npm test
```

```bash
cd apps/client
npm test
npm run lint
npm run build
```

Use `npm ci` instead of `npm install` in CI or whenever a clean, lockfile-exact installation is required.
