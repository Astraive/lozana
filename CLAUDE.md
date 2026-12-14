# Lozana Agent Instructions

Lozana is the Vite + React 19 + TypeScript observability dashboard UI for Loza.

## Key Commands

- `bun install` — install dependencies
- `bun run dev` — start Vite dev server on `http://localhost:3000` (configured in `vite.config.ts`)
- `bun run build` — type-check (`tsc -b`) and build static bundle into `dist/`
- `bun run lint` — run ESLint on `src/`
- `bun run test:ci` — run Vitest suite with minimum test count gate
- `bun run check:env` — verify `VITE_*` variables stay aligned across docs, `src/vite-env.d.ts`, and code
- `bun run check:docs` — verify dev port, per-file `VITE_*` docs, Docker examples, routes, `src/` structure, and relative links

## Security & Configuration Rules

- Never place secrets, tokens, or API keys in `VITE_*` variables; they are inlined into the public browser bundle.
- `LOZA_API_KEY` is server-only for the Vite dev proxy in `vite.config.ts`. Browser runtime tokens are entered on `/settings` and stored only in `sessionStorage`.
- Keep [README.md](README.md), [docs/ports.md](docs/ports.md), and [.env.example](.env.example) synchronized whenever changing ports, environment variables, routes (`src/app/app.tsx`), or top-level `src/` directories.
