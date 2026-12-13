# Lozana 0.3.1

## Highlights

- Verifies named PostgreSQL and ClickHouse Collector connections in CI.
- Preserves grouped error-type labels in the Overview top-errors chart.
- Keeps selected database connection state nonsecret and Collector-scoped.
- Saves edited panels created from the dashboard page's Add Panel flow.
- Keeps request cancellation active until Collector and Cortex JSON bodies finish parsing.
- Displays normalized sink status consistently with its health styling and keeps error counts separate.
- Distinguishes failed Collector database-connection loading from a successful empty result and provides retry.

Lozana remains a private package. Release verification uses `bun install --frozen-lockfile`,
`bun run lint`, `bun run build`, and `bun run test`, plus container validation matching CI:

```bash
docker build -t lozana:ci .
docker run -d --name lozana-ci-validate -p 127.0.0.1:8080:8080 lozana:ci
docker exec lozana-ci-validate id -un          # expects: lozana
docker exec lozana-ci-validate nginx -t
curl -fsSI http://127.0.0.1:8080/             # expects HTTP 200 and security headers
docker rm -f lozana-ci-validate
```
