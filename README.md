# EdumenAI — Phase 01

AI-powered marking and learning feedback platform for Oxford AQA IGCSE ESL Exercise 4 (Article Writing).

## Tech Stack

- **Monorepo:** pnpm workspaces + Turbo
- **Backend (`apps/api`):** Node.js 22+, Express, TypeScript, Prisma, PostgreSQL
- **Frontend (`apps/web`):** Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS
- **Shared (`packages/shared`):** Zod schemas + TypeScript types
- **Deployment:** Dokploy via Nixpacks (GitHub-connected)

## Local Development

### Prerequisites

- Node.js >= 22
- pnpm >= 9
- PostgreSQL 16+ (or use Docker locally)

### Install

```bash
pnpm install
```

### Environment

Backend API and Frontend Web use dedicated environment files:

```bash
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env
```

Required variables:

- **Backend (`apps/api/.env`):** `DATABASE_URL`, `APP_ENCRYPTION_KEY`, and at least one AI key (e.g. `GEMINI_API_KEY` or `OPENROUTER_API_KEY` — or configure via Admin BYOK).
- **Frontend (`apps/web/.env`):** `NEXT_PUBLIC_API_URL`, `API_INTERNAL_URL` (e.g. `http://localhost:4000`).

### Database

```bash
# Generate Prisma Client
pnpm db:generate

# Run migrations
pnpm db:migrate

# Seed Exercise 4 prompt/rubric version 1
pnpm db:seed
```

### Run

```bash
# Run both api and web
pnpm dev

# Or individually
pnpm dev:api
pnpm dev:web
```

### Build

```bash
pnpm build
```

## Dokploy Deployment (Nixpacks)

Deploy both services directly from the GitHub repository. No Dockerfiles are required.

### Service: `api`

| Setting | Value |
|---------|-------|
| Build Path | `/` (repository root, required for pnpm workspace packages like `@edumenai/shared`) |
| Build Command | `pnpm install --frozen-lockfile && pnpm build:api` |
| Start Command | `pnpm db:migrate && pnpm start:api` |
| Port | `4000` |

**Environment variables:**

```bash
NODE_ENV=production
PORT=4000
DATABASE_URL=<Dokploy Postgres connection string>
AI_PROVIDER=google
AI_MODEL=gemini-3.5-flash
GEMINI_API_KEY=<your-key>
AI_TIMEOUT_MS=120000
```

### Service: `web`

| Setting | Value |
|---------|-------|
| Build Path | `/` (repository root, required for pnpm workspace packages like `@edumenai/shared`) |
| Build Command | `pnpm install --frozen-lockfile && pnpm build:web` |
| Start Command | `pnpm start:web` |
| Port | `3000` |

**Environment variables:**

```bash
NODE_ENV=production
PORT=3000
NEXT_PUBLIC_API_URL=https://api.yourdomain.com
API_INTERNAL_URL=https://api.yourdomain.com
```

### Important Networking Notes

- `NEXT_PUBLIC_API_URL` is called directly by the browser at runtime (no build-time `rewrites()`). It must be a publicly resolvable HTTPS URL.
- `API_INTERNAL_URL` is used only at runtime by Next.js server-side calls (SSR / route handlers). In Dokploy, set this to the public API domain (or an internal service URL if reachable on the same network).
- Do **not** use internal hostnames like `http://api:4000` for `NEXT_PUBLIC_API_URL`; browsers cannot resolve them.

### Health Check

The API exposes:

```http
GET /health
```

Returns:

```json
{
  "status": "ok",
  "db": "connected",
  "timestamp": "2026-11-22T00:00:00.000Z"
}
```

Configure Dokploy to use `/health` as the health-check path for the `api` service.

## Project Structure

```text
apps/
  api/              # Express + Prisma backend
  web/              # Next.js frontend
packages/
  shared/           # Shared Zod schemas and TypeScript types
```

## License

MIT
