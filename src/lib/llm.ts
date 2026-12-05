// Client-side wrapper for the /api/generate serverless proxy.
// The browser never sees the HCNSEC API key — it lives in the server env only.

export interface LlmUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  reasoning_tokens?: number;
}

export interface GenerateResult {
  code: string;
  raw: string;
  usage: LlmUsage;
  model: string;
  mode: 'with' | 'without';
}

export interface Violation {
  standard_id: string;
  severity: 'high' | 'medium' | 'low';
  detail: string;
}

export interface ReviewResult {
  review: {
    violations?: Violation[];
    passed?: number;
    checked?: number;
  } | string;
  raw: string;
  usage: LlmUsage;
  model: string;
}

export interface GenerateStatus {
  configured: boolean;
  model: string;
}

async function request<T>(op: string, args: Record<string, unknown> = {}): Promise<T> {
  // GET-only: POST hangs on this Vercel project (see api/meko.ts),
  // so every op goes through a GET with JSON args.
  const qs = new URLSearchParams({ op, args: JSON.stringify(args) });
  const res = await fetch(`/api/generate?${qs.toString()}`);
  const body = (await res.json()) as { data?: T; error?: string };
  if (!res.ok) throw new Error(body.error ?? `LLM request failed (${op})`);
  return body.data as T;
}

export const llm = {
  status: () => request<GenerateStatus>('status'),
  generate: (args: { task: string; standards: string[]; mode: 'with' | 'without' }) =>
    request<GenerateResult>('generate', args),
  review: (args: { code: string; standards: Array<{ id: string; text: string }> }) =>
    request<ReviewResult>('review', args),
};
