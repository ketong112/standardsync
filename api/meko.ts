// Vercel serverless proxy for Meko Cloud.
// The Meko API key lives in the server environment only (MEKO_API_KEY).
// The browser calls /api/meko and never sees the key.

const REST_BASE = process.env.MEKO_REST_BASE ?? 'https://api.mekodata.ai/api/v1';
const MCP_URL = process.env.MEKO_MCP_URL ?? 'https://mcp.mekodata.ai/mcp';
const DATAPACK_ID = process.env.MEKO_DATAPACK_ID ?? '';
const API_KEY = process.env.MEKO_API_KEY ?? '';

const HEADERS: Record<string, string> = {
  Authorization: `Bearer ${API_KEY}`,
  'User-Agent': 'StandardSync/1.0',
};

function json(res: any, status: number, data: unknown) {
  res.status(status).json({ data });
}

function fail(res: any, status: number, message: string) {
  res.status(status).json({ error: message });
}

async function rest(path: string, init?: RequestInit) {
  const res = await fetch(`${REST_BASE}${path}`, {
    ...init,
    headers: { ...HEADERS, 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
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
      `Meko REST ${res.status}`;
    throw new Error(msg);
  }
  return (body as { data?: unknown })?.data ?? body;
}

/** Call one MCP tool over streamable HTTP (SSE) and unwrap its result. */
async function mcp(tool: string, args: Record<string, unknown>): Promise<unknown> {
  const res = await fetch(MCP_URL, {
    method: 'POST',
    headers: {
      ...HEADERS,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: Date.now(),
      method: 'tools/call',
      params: { name: tool, arguments: args },
    }),
  });
  const text = await res.text();
  // SSE frames arrive with CRLF line endings; a single message's data can
  // span several `data:` lines, so collect them and parse the joined text.
  const dataLines: string[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
  }
  let payload: any = null;
  if (dataLines.length > 0) {
    try {
      payload = JSON.parse(dataLines.join('\n'));
    } catch {
      for (const d of dataLines) {
        try {
          const parsed = JSON.parse(d);
          if (parsed && typeof parsed === 'object' && ('result' in parsed || 'error' in parsed)) {
            payload = parsed;
          }
        } catch {
          // ignore non-JSON frames
        }
      }
    }
  }
  if (!payload) {
    try {
      payload = JSON.parse(text);
    } catch {
      throw new Error(`Meko MCP ${res.status}: unreadable response`);
    }
  }
  if (payload.error) {
    throw new Error(payload.error.message ?? `Meko MCP error (${tool})`);
  }
  const result = payload.result ?? {};
  // structuredContent.result and content[0].text are JSON *strings* — parse them.
  let out: unknown = result.structuredContent?.result;
  if (out === undefined) out = result.content?.[0]?.text ?? result;
  if (typeof out === 'string') {
    try {
      out = JSON.parse(out);
    } catch {
      // keep the raw string
    }
  }
  return out;
}

const MCP_OPS: Record<string, string> = {
  memory_add: 'memory_add',
  memory_search: 'memory_search',
  memory_promote: 'memory_promote',
  knowledge_search: 'knowledgebase_search',
  context_search: 'context_search',
  conversation_create: 'conversation_create',
  conversation_get: 'conversation_get',
  conversation_add_message: 'conversation_add_message',
};

export default async function handler(req: any, res: any) {
  if (!API_KEY) {
    fail(res, 500, 'Server is missing MEKO_API_KEY');
    return;
  }
  if (!DATAPACK_ID) {
    fail(res, 500, 'Server is missing MEKO_DATAPACK_ID');
    return;
  }

  try {
    if (req.method === 'GET') {
      const op = String(req.query?.op ?? '');
      if (op === 'datapack') {
        json(res, 200, await rest(`/datapacks/${DATAPACK_ID}`));
        return;
      }
      if (op === 'memories') {
        // Private memories awaiting a promote/keep decision.
        // (Promoted memories leave this list and live in the shared layer.)
        const out = (await rest(`/memories?datapack_id=${DATAPACK_ID}&scope=learnings&page_size=100`)) as {
          memories?: unknown[];
        };
        json(res, 200, out.memories ?? []);
        return;
      }
      if (op === 'documents') {
        const out = (await rest(`/datapacks/${DATAPACK_ID}/knowledge-bases/documents`)) as {
          items?: unknown[];
        };
        json(res, 200, out.items ?? []);
        return;
      }
      fail(res, 400, `Unknown read op: ${op}`);
      return;
    }

    if (req.method === 'POST') {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const op = String(body.op ?? '');
      const tool = MCP_OPS[op];
      if (!tool) {
        fail(res, 400, `Unknown op: ${op}`);
        return;
      }
      const { op: _op, ...args } = body;
      const out = await mcp(tool, { datapack_id: DATAPACK_ID, ...args });
      json(res, 200, out);
      return;
    }

    fail(res, 405, 'Method not allowed');
  } catch (err) {
    fail(res, 502, err instanceof Error ? err.message : 'Meko request failed');
  }
}
