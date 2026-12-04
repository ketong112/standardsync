// The 8 coding standards seeded into the StandardSync datapack
// (seed/standards.json). They were added as memories by the Teacher agent
// and promoted to shared memory, so every connected coding agent retrieves
// them. The live proof is the datapack's collective_memory_count (8).

export interface Standard {
  id: string;
  title: string;
  category: string;
  text: string;
}

export const SEEDED_STANDARDS: Standard[] = [
  {
    id: 'money-integers',
    title: 'Money is integers, never floats',
    category: 'correctness',
    text: 'Team standard: all money values are integers in minor units (cents), never floats. A price of $10.50 is stored as 1050. Floating point arithmetic loses cents; integer arithmetic does not.',
  },
  {
    id: 'api-retry',
    title: 'Retry external API calls',
    category: 'reliability',
    text: 'Team standard: all external API calls retry with exponential backoff, max 3 attempts, before surfacing an error. A single transient failure must never fail a user-facing operation.',
  },
  {
    id: 'parameterized-sql',
    title: 'Parameterized SQL only',
    category: 'security',
    text: 'Team standard: all SQL uses parameterized queries. Never build SQL by concatenating strings with user input — that is an injection vulnerability.',
  },
  {
    id: 'jsdoc',
    title: 'Document public functions',
    category: 'readability',
    text: 'Team standard: every public function has a JSDoc comment describing its inputs, outputs, and the errors it can return. Undocumented public functions fail code review.',
  },
  {
    id: 'result-objects',
    title: 'Return Result objects, do not throw',
    category: 'correctness',
    text: 'Team standard: errors are returned as typed Result objects ({ ok: true, value } or { ok: false, error }), never thrown across module boundaries. Callers handle the error branch explicitly.',
  },
  {
    id: 'utc-timestamps',
    title: 'UTC ISO 8601 timestamps',
    category: 'correctness',
    text: 'Team standard: all timestamps are UTC ISO 8601 strings. Never store local time. Convert to the user\u2019s timezone only at the display layer.',
  },
  {
    id: 'env-secrets',
    title: 'Secrets come from the environment',
    category: 'security',
    text: 'Team standard: secrets and API keys come from environment variables only. Never hardcode a credential, token, or password in source code, tests, or sample data.',
  },
  {
    id: 'request-ids',
    title: 'Every response carries a request id',
    category: 'observability',
    text: 'Team standard: every API response includes a request id (header X-Request-Id and a requestId field in the JSON body) so any error can be traced through the logs.',
  },
];
