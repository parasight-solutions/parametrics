# ParaMetrics

ParaMetrics is a JavaScript application for managing Google Business Profile locations, posts, reviews, reports, and scheduled background work.

## Project structure

Each application is installed and run independently. There is no root npm workspace or root `npm run dev` command.

```text
apps/
├── api/       Express API, workers, and scheduler
├── web/       Legacy frontend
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
cp apps/web/.env.example apps/web/.env
cp apps/client/.env.example apps/client/.env
```

PowerShell equivalent:

```powershell
Copy-Item apps/api/.env.example apps/api/.env
Copy-Item apps/web/.env.example apps/web/.env
Copy-Item apps/client/.env.example apps/client/.env
```

Fill in the required API secrets and provider credentials in `apps/api/.env`. Never commit real `.env` files.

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

## Run the legacy frontend

Open another terminal:

```bash
cd apps/web
npm install
npm run dev
```

The legacy frontend runs at `http://localhost:3000`.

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
cd apps/web
npm test -- --run
npm run lint
npm run build
```

```bash
cd apps/client
npm test
npm run lint
npm run build
```

Use `npm ci` instead of `npm install` in CI or whenever a clean, lockfile-exact installation is required.
