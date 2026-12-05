// Vercel serverless proxy for LLM code generation (HCNSEC gateway).
// The HCNSEC API key lives in the server environment only (HCNSEC_API_KEY).
// The browser calls /api/generate and never sees the key.
//
// GET-only by default: POST hangs on this Vercel project (see api/meko.ts).
// Args arrive as one JSON-encoded `args` query param. The POST branch is
// kept in case the platform behavior changes.

const HCNSEC_BASE = process.env.HCNSEC_BASE ?? 'https://api.hcnsec.cn/v1';
const HCNSEC_MODEL = process.env.HCNSEC_MODEL ?? 'DeepSeek-V4.1-Flash';
const API_KEY = process.env.HCNSEC_API_KEY ?? '';

const GENERATE_MODEL = HCNSEC_MODEL;

interface Usage {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  reasoning_tokens?: number;
}

function json(res: any, status: number, data: unknown) {
  res.status(status).json({ data });
}

function fail(res: any, status: number, message: string) {
  res.status(status).json({ error: message });
}

async function chat(messages: Array<{ role: string; content: string }>, maxTokens: number) {
  const res = await fetch(`${HCNSEC_BASE}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${API_KEY}`,
    },
    body: JSON.stringify({
      model: GENERATE_MODEL, // explicit model id — never the `auto` router
      messages,
      max_tokens: maxTokens,
      temperature: 0,
    }),
  });
  const text = await res.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    // keep raw text
  }
  if (!res.ok) {
    const msg =
      (body as { error?: { message?: string }; message?: string })?.error?.message ??
      (body as { message?: string })?.message ??
      `HCNSEC ${res.status}`;
    throw new Error(msg);
  }
  const choice = (body as { choices?: Array<{ message?: { content?: string } }> }).choices?.[0];
  const usage = (body as { usage?: Usage }).usage ?? {};
  const content = choice?.message?.content ?? '';
  const model = (body as { model?: string }).model ?? GENERATE_MODEL;
  return { content, usage, model };
}

function extractCode(content: string): string {
  const m = content.match(/```(?:typescript|ts|javascript|js)?\n?([\s\S]*?)```/);
  if (m) return m[1].trim();
  return content.trim();
}

function buildGeneratePrompt(task: string, standards: string[], mode: 'with' | 'without') {
  const system =
    'You are a senior TypeScript engineer writing production code for a team. ' +
    'Return ONLY the code, in a single TypeScript code block. No explanation, no markdown outside the code block.';
  if (mode === 'with') {
    return {
      system,
      user:
        'Team standards (follow each one exactly):\n' +
        standards.map((s) => `- ${s}`).join('\n') +
        `\n\nTask: ${task}\n\nWrite the complete function. Use only standard TypeScript plus the fetch/db helpers implied by the standards; do not invent new dependencies.`,
    };
  }
  return {
    system,
    user: `Task: ${task}\n\nWrite the complete function.`,
  };
}

function buildReviewPrompt(code: string, standards: Array<{ id: string; text: string }>) {
  const system =
    'You are a strict code reviewer. Check the code against each team standard below. ' +
    'Return JSON only, no other text: {"violations": [{"standard_id": "...", "severity": "high|medium|low", "detail": "..."}], "passed": <number of standards satisfied>, "checked": <total standards checked>}. ' +
    'A standard is satisfied only if the code clearly implements it; if it is unclear or absent, count it as a violation.';
  const user =
    'Team standards:\n' +
    standards.map((s, i) => `${i + 1}. [${s.id}] ${s.text}`).join('\n') +
    '\n\nCode to review:\n```typescript\n' +
    code +
    '\n```';
  return { system, user };
}

interface GenerateArgs {
  task?: string;
  standards?: string[];
  mode?: 'with' | 'without';
}

interface ReviewArgs {
  code?: string;
  standards?: Array<{ id: string; text: string }>;
}

async function handleOp(op: string, args: Record<string, unknown>) {
  if (op === 'status') {
    return { configured: API_KEY.length > 0, model: GENERATE_MODEL };
  }
  if (!API_KEY) {
    throw new Error('Server is missing HCNSEC_API_KEY');
  }
  if (op === 'generate') {
    const a = args as unknown as GenerateArgs;
    const task = String(a.task ?? '').trim();
    const mode = a.mode === 'without' ? 'without' : 'with';
    const standards = Array.isArray(a.standards) ? a.standards.map(String) : [];
    if (!task) throw new Error('generate needs a task');
    if (mode === 'with' && standards.length === 0) {
      throw new Error('generate with Meko needs at least one retrieved standard');
    }
    const { system, user } = buildGeneratePrompt(task, standards, mode);
    // Token budget (measured 5 Dec 2026): these reasoning models spend
    // ~2,500-6,000 tokens reasoning on a code task before answering. A 2,000
    // budget returns empty output (finish_reason `length`); 6,000 is the
    // minimum that returns real code for the WITH prompt. Note: at this
    // budget a single call can take 60-250s, past Vercel's 60s function
    // limit — the UI surfaces that timeout honestly and points at the
    // verified run artifacts instead of pretending the call worked.
    const out = await chat(
      [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      6000,
    );
    return { code: extractCode(out.content), raw: out.content, usage: out.usage, model: out.model, mode };
  }
  if (op === 'review') {
    const a = args as unknown as ReviewArgs;
    const code = String(a.code ?? '').trim();
    const standards = Array.isArray(a.standards) ? a.standards : [];
    if (!code) throw new Error('review needs code');
    if (standards.length === 0) throw new Error('review needs standards');
    const { system, user } = buildReviewPrompt(code, standards);
    // Same reasoning-token floor as generate: the review call also reasons
    // (~4,000 tokens on real code) and empties at 1,500.
    const out = await chat(
      [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      6000,
    );
    let review: unknown = out.content;
    try {
      review = JSON.parse(out.content);
    } catch {
      const m = out.content.match(/\{[\s\S]*\}/);
      if (m) {
        try {
          review = JSON.parse(m[0]);
        } catch {
          // keep raw text
        }
      }
    }
    return { review, raw: out.content, usage: out.usage, model: out.model };
  }
  throw new Error(`Unknown op: ${op}`);
}

export default async function handler(req: any, res: any) {
  try {
    if (req.method === 'GET') {
      const op = String(req.query?.op ?? '');
      const argsRaw = req.query?.args;
      let args: Record<string, unknown> = {};
      if (typeof argsRaw === 'string' && argsRaw) {
        try {
          args = JSON.parse(argsRaw) as Record<string, unknown>;
        } catch {
          fail(res, 400, 'args must be JSON');
          return;
        }
      }
      json(res, 200, await handleOp(op, args));
      return;
    }
    if (req.method === 'POST') {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const op = String(body.op ?? '');
      const { op: _op, ...args } = body;
      json(res, 200, await handleOp(op, args));
      return;
    }
    fail(res, 405, 'Method not allowed');
  } catch (err) {
    fail(res, 502, err instanceof Error ? err.message : 'LLM request failed');
  }
}
