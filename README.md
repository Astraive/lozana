<p align="center">
  <img src="https://github.com/Astraive/loza/blob/main/assets/branding/loza-horizontal.png?raw=true" alt="Loza" width="320">
  <h1 align="center">Lozana</h1>
  <p align="center">
    <a href="https://github.com/Astraive/lozana/actions/workflows/lozana-ci.yml"><img src="https://github.com/Astraive/lozana/actions/workflows/lozana-ci.yml/badge.svg" alt="Lozana CI"></a>
  </p>
  <p align="center">
    <strong>Dashboard and analytics UI for Loza</strong>
  </p>
</p>

---

## Overview

Lozana is a Vite + React 19 single-page application providing real-time observability dashboards for the Loza platform.

## Tech Stack

| Layer | Technology |
|-------|------------|
| Build | Vite |
| Framework | React 19 |
| Routing | react-router-dom v7 |
| UI Components | shadcn/ui |
| Styling | Tailwind CSS v4 |
| State | Zustand + TanStack Query |
| Charts | Recharts |
| Editor | Monaco Editor |

## Development

```bash
bun install
bun run dev
```

Open [http://localhost:3000](http://localhost:3000). See [docs/ports.md](docs/ports.md) for the full port map.

## Build

```bash
bun run build
```

Output is in `dist/`.

## Configuration

Copy `.env.example` to `.env` for local development, or set the variables in the build environment. See [.env.example](.env.example) for reference.

### Client build-time variables

Vite inlines `VITE_*` variables into the public browser bundle at build time. They cannot be changed after the build and must never contain secrets or credentials.

| Variable | Description | Default |
|----------|-------------|---------|
| `VITE_LOZANA_API_URL` | Collector HTTP API URL | `http://localhost:9308` |
| `VITE_LOZANA_WS_URL` | Collector WebSocket URL | `ws://localhost:9308` |
| `VITE_CORTEX_URL` | Cortex HTTP API URL | `http://localhost:9312` |
| `VITE_WS_URL` | Live-tail WebSocket URL | `ws://localhost:9308/ws/tail` |
| `VITE_LOZANA_ALLOWED_ORIGINS` | Comma-separated allowlist of non-loopback API origins | (empty) |

The plaintext defaults are for localhost-only development. Non-loopback endpoints must use `https://` / `wss://` and be either same-origin or listed in `VITE_LOZANA_ALLOWED_ORIGINS`. Credentials are sent only as bearer headers over validated HTTP(S) endpoints — never in WebSocket subprotocols.

### Server-only dev-proxy variables

Variables without the `VITE_` prefix stay in the Node process and are never exposed to the browser bundle.

| Variable | Description | Default |
|----------|-------------|---------|
| `LOZA_API_KEY` | Collector API key injected by the Vite dev proxy (`vite.config.ts`) as `Authorization: Bearer …` during `bun run dev` | (empty) |

> [!WARNING]
> Never put an API key, token, password, or any other secret in a `VITE_*` variable: it would be published in the public JavaScript bundle.
> - **Local Vite dev server (`bun run dev`)**: `LOZA_API_KEY` is read only by the Node dev proxy in `vite.config.ts` and is never exposed to the browser.
> - **Browser runtime (`/settings`)**: The collector API token used directly by the SPA is entered on the `/settings` page and kept only in `sessionStorage` for the current tab; it is never read from environment variables.
> - **Production deployments**: Do not embed a key in the SPA bundle — either enter the token at runtime on `/settings` or configure your reverse proxy to inject the `Authorization` header server-side.

Run `bun run check:env` and `bun run check:docs` to verify that documented variables, ports, routes, and links stay in sync with the codebase.

## Docker

`Dockerfile` builds the static SPA bundle with Bun and serves it via nginx on port `8080`. It currently accepts three `VITE_*` build arguments (`VITE_LOZANA_API_URL`, `VITE_LOZANA_WS_URL`, and `VITE_CORTEX_URL`):

```bash
docker build -t lozana \
  --build-arg VITE_LOZANA_API_URL=http://collector:9308 \
  --build-arg VITE_LOZANA_WS_URL=ws://collector:9308 \
  --build-arg VITE_CORTEX_URL=http://cortex:9312 \
  .
docker run -p 8080:8080 lozana
```

`VITE_*` values are compiled into the static bundle at build time, so passing environment variables at container startup has no effect on an already-built image. To reconfigure a running container without rebuilding, open `http://localhost:8080/settings` and set the endpoints there — those overrides are stored in the browser (`localStorage` for non-secret URLs, `sessionStorage` for the API key) and take precedence over the baked-in defaults.

## Authentication model

Lozana uses API-key authentication. The **collector API token** is entered on the `/settings` page and kept only for the current browser session (`sessionStorage`). It is attached as `Authorization: Bearer <token>` to collector requests, along with the `X-Loza-Env` / `X-Loza-Collector` tenancy headers. The backend remains the authority that validates the key; client-side route gating is defense in depth only.

Every app route except `/settings` requires a configured collector token and redirects to `/settings` when one is missing. `/settings` stays public so a token can be entered there.

Cortex is a **separate trust domain** with its own optional API token, also configured on `/settings`. The collector token and collector tenancy headers are never forwarded to Cortex: Cortex requests carry only their own credential (if set), `Content-Type`, and `X-Request-Id`.

## Token storage policy

Bearer tokens (API keys / session tokens) must never be written to `localStorage`, where any script on the page can read them and they persist after the tab is closed.

- The API key is kept in `sessionStorage` only (`src/stores/app.store.ts`), which is scoped to the current tab and cleared when it closes. Any legacy `localStorage` copy is removed on load.
- Session data (`src/lib/auth/session.ts`) is likewise stored only in `sessionStorage`. `getSession()` fails closed: a session with a missing, malformed, or past `expiresAt` is rejected and removed. Tokens are never written to `localStorage`.
- Non-secret preferences (URLs, theme, layout) may remain in `localStorage`.

## Routes

| Path | Description |
|------|-------------|
| `/` | Overview dashboard |
| `/explore` | Event explorer |
| `/traces` | Trace viewer |
| `/errors` | Error browser |
| `/services` | Service map |
| `/dashboards` | Dashboard builder |
| `/queries` | LQL query editor |
| `/alerts` | Alert rules |
| `/collector` | Collector status |
| `/incidents` | Incident workbench |
| `/settings` | Configuration |

## Project Structure

```
src/
├── app/              # App shell, routing, providers
├── components/       # Shared UI components (ui/, layout/, charts/)
├── lib/              # API clients, auth, utilities, and helpers
├── pages/            # Route page components
├── server/           # Node-only dev-server proxy helpers
├── stores/           # Zustand state stores
├── styles/           # Global styles and tokens
├── test/             # Vitest unit and component tests
└── types/            # Shared TypeScript types
```

## License

[MIT](https://github.com/Astraive/loza/blob/main/LICENSE)
