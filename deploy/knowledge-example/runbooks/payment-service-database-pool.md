---
services: [payment-service]
tags: [database, connection-pool, hikari]
updated: 2026-10-02
url: https://wiki.example.com/runbooks/payment-db-pool
---

# Payment service: database pool exhausted

Use this when payment-service slows down because requests wait for a database connection. Owner: payments on-call.

## Symptoms

- p95 latency on `POST /payments` above 800 ms while CPU stays flat.
- Logs show `Connection is not available, request timed out after 30000ms`.
- `hikaricp_connections_pending` above zero for more than two minutes.

## Checks

1. Compare `hikaricp_connections_active` with the configured maximum (40 per pod).
2. Look for a deploy in the last hour that changed queries or transaction scope.
3. Check slow queries on the primary before blaming the pool size.

## Mitigation

If a release in the last hour introduced the saturation, roll back that release first.
Do not raise `maximumPoolSize` above 60: the primary allows 600 connections across all services.
