# Acme Pay — Service Architecture

Acme Pay is a small payment service used as the sample repository for the
StandardSync demo. It charges customers, refunds payments, and lists
transactions. The service is intentionally small so a demo agent can read the
whole codebase in one session.

## Modules

- `src/api/` — HTTP handlers. Every handler validates input, calls one service
  function, and returns a JSON envelope `{ ok, data, requestId }`.
- `src/services/` — business logic. `charges.ts` creates charges,
  `refunds.ts` refunds them, `customers.ts` manages customer records.
- `src/db/` — database access. All queries are parameterized; the module
  exposes `query(sql, params)` and nothing else. Raw string-built SQL is
  rejected in review.
- `src/lib/` — shared helpers: `money.ts` (minor-unit helpers), `retry.ts`
  (exponential backoff for external calls), `result.ts` (typed Result
  objects), `ids.ts` (request id generation).

## Data model

- `charges` — one row per charge. `amount_minor` is an integer number of
  cents. There is no float money column anywhere in the schema.
- `refunds` — one row per refund, referencing `charges.id`.
- `customers` — one row per customer. Email is unique.

## External dependencies

- Payment provider API (charge + refund calls). Every call goes through the
  retry helper: up to 3 attempts with exponential backoff.
- PostgreSQL. All timestamps are stored as UTC; the API returns ISO 8601
  strings.

## Conventions

See `API-CONVENTIONS.md` for the HTTP contract and `CODING-STANDARDS.md`
for the team rules every agent must follow. Both documents live in this
datapack's knowledge base, and the same rules are stored as shared memories
so any connected coding agent can retrieve them.
