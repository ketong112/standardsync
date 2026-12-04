# StandardSync — One Memory, Every Coding Agent

ContextCon (HackerEarth / YugabyteDB Meko), Theme 01: Coding agents and ADLC.
A team teaches its coding standards once; every connected coding agent follows
them from one shared Meko datapack.

**Live demo:** https://standardsync-mauve.vercel.app
**Challenge:** https://www.hackerearth.com/lp/challenges/contextcon
**Team:** Ardi's Team (solo, ardi ketong)

## The problem

Engineering teams run several coding agents at once (Claude Code, Cursor,
Codex). Each agent starts from zero: team standards drift across separate
rules files, and architecture decisions made in one agent's session are lost
to the next. StandardSync gives the team one shared memory — a Meko datapack —
so a standard taught once is followed by every agent, automatically.

## The demo flow

1. **Teach once (Teacher agent).** Type a standard in the Teacher panel. It is
   saved as a private memory in the `standardsync` datapack.
2. **Approve (human).** Promote the memory to shared. It moves into the
   datapack's collective layer.
3. **Fresh agent (Coder agent).** A new Coder session — never told the
   standards — is given a task. It retrieves the matching standards from the
   shared datapack (memory + knowledge base) and writes code that follows
   them. The "With Meko / Without Meko" toggle shows the difference.
4. **Trace.** Every session is a stored conversation. The trace view replays
   turns, inputs, outputs, and reasoning — answering "why did the agent do
   that?" for every decision.

The killer beat: ask the Coder for a payment helper. Without Meko it uses
floats for money. With Meko it uses integer minor units — and the retrieved
memory card proves the standard came from shared memory, not the prompt.

## Two different coding agents, one datapack

Theme 01 requires at least 2 different coding agents connected to the same
datapack. This app's Teacher and Coder are in-app personas for the scaffold.
The full demo connects two real tools with `meko agent connect` (e.g. Claude
Code + Codex), both pointed at this same datapack, and shows them producing
consistent code from the same retrieved standards — with a before/after
measurement of rule violations.

## Architecture

```
Frontend (Vercel): Vite + React + TypeScript + Tailwind
  - Teacher panel, Coder panel, shared-standards view, knowledge search, trace view
Server (Vercel serverless, api/meko.ts):
  - Thin proxy to Meko Cloud. The API key lives in the server env only;
    the browser never sees it.
  - All ops go through GET (op + JSON args in the query string): POST hangs
    on this Vercel Node function (GETs return in ~1s, every POST hangs —
    including a bodyless POST to an unknown op — while POSTs to other Vercel
    projects from the same machine return in ~2s). The handler code itself
    is proven fine locally (POST unknown_op returns 400 in 10ms), so the
    hang is platform-side; GET-only keeps the app working for every visitor.
  - The MCP client reads the SSE stream incrementally and resolves on the
    first complete JSON-RPC frame (the server may hold the stream open),
    with a 25s abort so a hung upstream fails fast instead of hanging.
Data (Meko Cloud datapack "standardsync"):
  - Memories: 8 seeded coding standards (promoted to shared) + anything the
    Teacher teaches at runtime
  - Knowledge: 3 sample repo docs (ARCHITECTURE.md, API-CONVENTIONS.md,
    CODING-STANDARDS.md), indexed for hybrid search
  - Conversations: every agent session, with decision traces
```

## Meko usage (what the judges score)

- **Datapack** — one workspace for the project's standards, decisions, history.
- **Knowledge base** — standards docs + sample repo docs, uploaded and searched.
- **Memory** — decisions saved once (`memory_add`) and recalled by every agent
  (`memory_search`, `context_search`).
- **Learning** — human-approved promotion (`memory_promote`) moves a private
  memory into the shared layer.
- **Traces** — `conversation_get` replays every turn with its reasoning.
- **Artifacts** — generated code is stored as datapack artifacts in the demo phase.

## Setup

```bash
npm install
cp .env.example .env   # fill in MEKO_API_KEY + MEKO_DATAPACK_ID (see below)
npm run dev            # local dev server
npm run build          # production build (kit check: must pass with zero errors)
```

### Environment variables

| Variable | Where | Notes |
|---|---|---|
| `MEKO_API_KEY` | server env only | Meko Cloud API key (`mko_tkn_...`), created in the Meko portal (Settings → API Keys). Never commit it, never put it in frontend code. |
| `MEKO_DATAPACK_ID` | server env only | The `standardsync` datapack id. |
| `MEKO_REST_BASE` | optional | Defaults to `https://api.mekodata.ai/api/v1`. |
| `MEKO_MCP_URL` | optional | Defaults to `https://mcp.mekodata.ai/mcp`. |

### Seeding the datapack

```bash
MEKO_API_KEY=<key> MEKO_DATAPACK_ID=<id> node scripts/seed.mjs
```

Seeds 8 coding standards as memories (then promotes them to shared) and
uploads the 3 sample repo docs into the knowledge base. Re-run only if the
datapack was reset — `memory_add` has no duplicate check.

## Deploy (Vercel)

```bash
npx vercel link --yes
npx vercel env add MEKO_API_KEY production      # paste the key (never commit it)
npx vercel env add MEKO_DATAPACK_ID production  # the datapack id
npx vercel deploy --prod --yes
```

## Scaffold vs. demo phase (honest status)

**Scaffold (this commit):** app live on Vercel; Teacher/Coder panels talk to
Meko Cloud for real (memory add/search/promote, knowledge search, traces);
seed data loaded; before/after code comparison is composed from the retrieved
standards (template preview).

**Still to build (demo phase):** LLM code generation for the Coder (via the
HCNSEC gateway), the two real `meko agent connect` tool integrations (Claude
Code + Codex) against this datapack, the before/after violation measurement,
token meter (baseline vs. Meko), artifact storage of generated code, and the
< 5 min demo video.

## License

MIT — see LICENSE.
