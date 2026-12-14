# Lozana Port Map

> All ports are configurable. Values below are canonical defaults.

## Lozana

| Port | Context | Config |
|------|---------|--------|
| 3000 | Dev server (Vite) | `server.port` in `vite.config.ts` |
| 8080 | Production container (nginx) | `listen 8080` / `EXPOSE 8080` in `Dockerfile` |

## Backend Connections

Lozana connects to these Loza backend services:

| Port | Service | Env Var |
|------|---------|---------|
| 9308 | Collector HTTP | `VITE_LOZANA_API_URL` |
| 9308 | Collector WebSocket | `VITE_LOZANA_WS_URL` |
| 9308 | Collector Live Tail WebSocket | `VITE_WS_URL` |
| 9312 | Cortex HTTP | `VITE_CORTEX_URL` |

## Configuration

Lozana is a Vite single-page application: `VITE_*` variables are inlined into the JavaScript bundle **at build time**. They cannot be changed with `docker run -e` or `--env-file`, and must never hold secrets because the bundle is public.

### Client build-time variables

| Variable | Description | Default |
|----------|-------------|---------|
| `VITE_LOZANA_API_URL` | Collector HTTP API URL | `http://localhost:9308` |
| `VITE_LOZANA_WS_URL` | Collector WebSocket URL | `ws://localhost:9308` |
| `VITE_CORTEX_URL` | Cortex HTTP API URL | `http://localhost:9312` |
| `VITE_WS_URL` | Live-tail WebSocket URL | `ws://localhost:9308/ws/tail` |
| `VITE_LOZANA_ALLOWED_ORIGINS` | Comma-separated allowlist of non-loopback API origins | (empty) |

### Server-only dev-proxy variables

| Variable | Description | Default |
|----------|-------------|---------|
| `LOZA_API_KEY` | Collector API key injected by the Vite dev proxy (`vite.config.ts`) as `Authorization: Bearer …` during `bun run dev` | (empty) |

### .env file (not committed)

For local development, copy [`.env.example`](../.env.example) to `.env`:

```bash
VITE_LOZANA_API_URL=http://localhost:9308
VITE_LOZANA_WS_URL=ws://localhost:9308
VITE_CORTEX_URL=http://localhost:9312
VITE_WS_URL=ws://localhost:9308/ws/tail
VITE_LOZANA_ALLOWED_ORIGINS=

# Server-only: used by the Vite dev proxy during `bun run dev`, never exposed to the browser.
LOZA_API_KEY=
```

`VITE_*` variables are inlined into the client bundle. `LOZA_API_KEY` has no `VITE_` prefix, so it stays in the Node process and is attached by the Vite dev proxy to proxied collector requests as an `Authorization: Bearer …` header during `bun run dev`. In the browser SPA itself (including production containers), the collector API token is entered on `/settings` and held only in `sessionStorage` — it is never read from environment variables. For production deployments that prefer server-side auth, inject the `Authorization` header at your reverse proxy instead of in the SPA.

### Docker

`Dockerfile` currently accepts three `VITE_*` build arguments (`VITE_LOZANA_API_URL`, `VITE_LOZANA_WS_URL`, and `VITE_CORTEX_URL`). Pass them with `--build-arg` to bake the endpoints into the image:

```bash
docker build -t lozana \
  --build-arg VITE_LOZANA_API_URL=http://collector:9308 \
  --build-arg VITE_LOZANA_WS_URL=ws://collector:9308 \
  --build-arg VITE_CORTEX_URL=http://cortex:9312 \
  .
docker run -p 8080:8080 lozana
```

### Runtime overrides (no rebuild)

Because `VITE_*` variables are fixed at build time, `docker run -e` and `--env-file` cannot change them on an already-built static nginx image. Instead, endpoints entered on the `/settings` page are stored in the browser (`localStorage` for non-secret URLs, `sessionStorage` for the API key) and take precedence over the baked-in defaults:

```bash
docker run -p 8080:8080 ghcr.io/astraive/lozana:latest
# Open http://localhost:8080/settings and set the URLs / API key.
```

Run `bun run check:env` and `bun run check:docs` to verify that documented variables, ports, routes, and links match the codebase.

## Deprecated Ports

| Old | New | Reason |
|-----|-----|--------|
| 8080 | 9312 | Cortex HTTP conflict |
| 8081 | 9308 | Wrong Cortex→Collector URL |
| 9090 | 9308 | Collector HTTP |
| 9091 | 9309 | Collector gRPC |
| 9100 | 9312 | Cortex HTTP |
| 9101 | 9313 | Cortex gRPC |
