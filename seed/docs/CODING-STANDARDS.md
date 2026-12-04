# Acme Pay — Coding Standards

These are the team standards for the Acme Pay sample repository. They are
stored in the StandardSync datapack twice: as this document in the knowledge
base, and as shared memories so any connected coding agent can retrieve them
before writing code.

## 1. Money is integers, never floats

All money values are integers in minor units (cents), never floats. A price
of $10.50 is stored as 1050. Floating point arithmetic loses cents; integer
arithmetic does not.

## 2. Retry external API calls

All external API calls retry with exponential backoff, max 3 attempts, before
surfacing an error. A single transient failure must never fail a
user-facing operation.

## 3. Parameterized SQL only

All SQL uses parameterized queries. Never build SQL by concatenating strings
with user input — that is an injection vulnerability.

## 4. Document public functions

Every public function has a JSDoc comment describing its inputs, outputs,
and the errors it can return. Undocumented public functions fail code
review.

## 5. Return Result objects, do not throw

Errors are returned as typed Result objects
(`{ ok: true, value }` or `{ ok: false, error }`), never thrown across
module boundaries. Callers handle the error branch explicitly.

## 6. UTC ISO 8601 timestamps

All timestamps are UTC ISO 8601 strings. Never store local time. Convert to
the user's timezone only at the display layer.

## 7. Secrets come from the environment

Secrets and API keys come from environment variables only. Never hardcode a
credential, token, or password in source code, tests, or sample data.

## 8. Every response carries a request id

Every API response includes a request id (header `X-Request-Id` and a
`requestId` field in the JSON body) so any error can be traced through the
logs.
