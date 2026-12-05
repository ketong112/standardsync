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

/** Call one MCP tool over streamable HTTP (SSE) and unwrap its result.
 * The MCP server may hold the SSE stream open after answering, so we read
 * incrementally and resolve as soon as one complete JSON-RPC response frame
 * has arrived — we never wait for the stream to end. A 25s abort keeps a
 * hung upstream from hanging the function. */
async function mcp(tool: string, args: Record<string, unknown>): Promise<unknown> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25000);
  try {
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
      signal: controller.signal,
    });
    if (!res.body) throw new Error(`Meko MCP ${res.status}: empty response`);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let payload: any = null;
    while (!payload) {
      const { done, value } = await reader.read();
      if (value) buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      for (const raw of lines) {
        const line = raw.trim();
        if (!line.startsWith('data:')) continue;
        try {
          const parsed = JSON.parse(line.slice(5).trim());
          if (parsed && typeof parsed === 'object' && ('result' in parsed || 'error' in parsed)) {
            payload = parsed;
            break;
          }
        } catch {
          // incomplete frame — keep reading
        }
      }
      if (payload) break;
      if (done) break;
      // Keep only the unterminated tail; a data frame split across chunks
      // completes when the next chunk arrives.
      const lastNl = buffer.lastIndexOf('\n');
      buffer = lastNl >= 0 ? buffer.slice(lastNl + 1) : buffer;
    }
    try {
      await reader.cancel();
    } catch {
      // ignore
    }
    if (!payload) throw new Error(`Meko MCP ${res.status}: unreadable response`);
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
  } finally {
    clearTimeout(timeout);
  }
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
  artifact_put: 'artifact_put',
  artifact_get: 'artifact_get',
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
      // All ops go through GET: POST hangs on this Vercel Node function
      // (GETs return in ~1s, every POST hangs — including a bodyless one to
      // an unknown op — while POSTs to other Vercel projects work fine).
      // Args arrive as one JSON-encoded `args` query param.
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
      const tool = MCP_OPS[op];
      if (tool) {
        const out = await mcp(tool, { datapack_id: DATAPACK_ID, ...args });
        json(res, 200, out);
        return;
      }
      fail(res, 400, `Unknown op: ${op}`);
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
