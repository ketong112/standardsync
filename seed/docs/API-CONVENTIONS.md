# Acme Pay — API Conventions

## Versioning

- All endpoints live under `/v1/`. Breaking changes ship as `/v2/`; `/v1/`
  is never broken in place.

## Envelope

Every response is JSON with this shape:

```json
{ "ok": true, "data": { "...": "..." }, "requestId": "req_01J..." }
```

On error:

```json
{ "ok": false, "error": { "code": "CHARGE_FAILED", "message": "..." }, "requestId": "req_01J..." }
```

The `requestId` is also sent as the `X-Request-Id` response header. Log it
with every error so support can trace a report to a single request.

## Errors

- `400` — invalid input (validation error, list the bad fields).
- `401` — missing or invalid API key.
- `404` — resource not found.
- `409` — conflict (e.g. duplicate idempotency key).
- `500` — unexpected failure. Never leak stack traces or SQL in the body.

## Idempotency

- `POST /v1/charges` accepts an `Idempotency-Key` header. Replaying the
  same key returns the original charge instead of charging twice.

## Money

- Amounts in requests and responses are integers in minor units (cents).
  `$10.50` is `1050`. Floats are rejected with `400`.

## Retries

- Clients should retry `500` and `503` responses with exponential backoff,
  max 3 attempts. The server retries its own calls to the payment provider
  the same way.

## Time

- All timestamps are UTC ISO 8601 strings (`2026-12-04T16:00:00Z`). Never
  return local time.
