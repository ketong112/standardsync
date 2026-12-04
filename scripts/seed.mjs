// Seed the StandardSync Cloud datapack:
//  - 8 coding standards as memories (teacher conversation), then promoted to shared
//  - 3 sample repo docs into the knowledge base (presigned upload flow)
//  - verification: a fresh coder conversation retrieves the teacher's memory
//
// Usage:
//   MEKO_API_KEY=<key> MEKO_DATAPACK_ID=<id> node scripts/seed.mjs
// The key is read from the environment only and never printed.

import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const KEY = process.env.MEKO_API_KEY ?? '';
const DATAPACK_ID = process.env.MEKO_DATAPACK_ID ?? '';
const MCP_URL = process.env.MEKO_MCP_URL ?? 'https://mcp.mekodata.ai/mcp';
const REST_BASE = process.env.MEKO_REST_BASE ?? 'https://api.mekodata.ai/api/v1';

if (!KEY || !DATAPACK_ID) {
  console.error('Missing MEKO_API_KEY or MEKO_DATAPACK_ID');
  process.exit(1);
}

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const HEADERS = {
  'Content-Type': 'application/json',
  Accept: 'application/json, text/event-stream',
  Authorization: `Bearer ${KEY}`,
  'User-Agent': 'StandardSync/1.0',
};

async function mcp(tool, args) {
  const res = await fetch(MCP_URL, {
    method: 'POST',
    headers: HEADERS,
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: Date.now(),
      method: 'tools/call',
      params: { name: tool, arguments: { datapack_id: DATAPACK_ID, ...args } },
    }),
  });
  const text = await res.text();
  // SSE frames arrive with CRLF line endings; a single message's data can
  // span several `data:` lines, so collect them and parse the joined text.
  const dataLines = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
  }
  let payload = null;
  if (dataLines.length > 0) {
    try {
      payload = JSON.parse(dataLines.join('\n'));
    } catch {
      for (const d of dataLines) {
        try {
          const parsed = JSON.parse(d);
          if (parsed && typeof parsed === 'object' && ('result' in parsed || 'error' in parsed)) payload = parsed;
        } catch { /* ignore */ }
      }
    }
  }
  if (!payload) {
    try {
      payload = JSON.parse(text);
    } catch {
      throw new Error(`MCP ${tool}: unreadable response (${res.status})`);
    }
  }
  if (payload.error) throw new Error(`MCP ${tool}: ${payload.error.message ?? JSON.stringify(payload.error)}`);
  const result = payload.result ?? {};
  // structuredContent.result and content[0].text are JSON *strings* — parse them.
  let out = result.structuredContent?.result;
  if (out === undefined) out = result.content?.[0]?.text ?? result;
  if (typeof out === 'string') {
    try { out = JSON.parse(out); } catch { /* keep the raw string */ }
  }
  return out;
}

async function rest(path) {
  const res = await fetch(`${REST_BASE}${path}`, { headers: HEADERS });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`REST ${path}: ${res.status} ${body?.error?.message ?? ''}`);
  return body.data ?? body;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function uploadDoc(conversationId, filename, bytes) {
  const hash = createHash('sha256').update(bytes).digest('hex');
  const head = Buffer.from(bytes.subarray(0, 3072)).toString('base64');
  const out = await mcp('knowledgebase_upload_document', {
    filename,
    size: bytes.length,
    content_hash: hash,
    content_head_base64: head,
    conversation_id: conversationId,
    agent_id: 'teacher:standardsync',
  });
  console.log(`  upload ${filename}: keys=${Object.keys(out ?? {}).join(',')} already=${out?.already_uploaded ?? false}`);
  if (out?.already_uploaded) return { filename, already: true, key: out.document_key ?? out.key ?? null };
  const url = out?.url;
  const key = out?.key ?? out?.document_key ?? null;
  const fields = out?.fields ?? null;
  if (!url || !fields) throw new Error(`No upload URL/fields returned for ${filename}: ${JSON.stringify(out).slice(0, 300)}`);
  // S3 presigned POST: multipart form with the returned fields, file last.
  const boundary = '----StandardSyncSeed' + Date.now().toString(16);
  const parts = [];
  for (const [k, v] of Object.entries(fields)) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${String(v)}\r\n`));
  }
  parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: text/markdown\r\n\r\n`));
  parts.push(bytes);
  parts.push(Buffer.from(`\r\n--${boundary}--\r\n`));
  const up = await fetch(url, {
    method: 'POST',
    body: Buffer.concat(parts),
    headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` },
  });
  console.log(`  POST ${filename}: ${up.status}`);
  if (![200, 201, 204].includes(up.status)) {
    const t = await up.text().catch(() => '');
    throw new Error(`Upload POST failed for ${filename}: ${up.status} ${t.slice(0, 300)}`);
  }
  // Poll indexing status.
  for (let i = 0; i < 30; i++) {
    await sleep(3000);
    const st = await mcp('knowledgebase_document_status', {
      document_key: key,
      conversation_id: conversationId,
      agent_id: 'teacher:standardsync',
    });
    const state = st?.state ?? st?.status ?? JSON.stringify(st).slice(0, 120);
    console.log(`  status ${filename}: ${state} (poll ${i + 1})`);
    if (state === 'completed') return { filename, key, state };
    if (state === 'failed' || state === 'abandoned' || state === 'oversized') {
      throw new Error(`Indexing ${state} for ${filename}: ${JSON.stringify(st).slice(0, 300)}`);
    }
  }
  throw new Error(`Indexing timed out for ${filename}`);
}

async function main() {
  const dp = await rest(`/datapacks/${DATAPACK_ID}`);
  console.log(`Datapack: ${dp.datapack_name} (memories=${dp.memory_count} knowledge=${dp.knowledge_count} collective=${dp.collective_memory_count})`);

  // 1. Teacher conversation + 8 standards as memories.
  const teacher = await mcp('conversation_create', { agent_id: 'teacher:standardsync', title: 'StandardSync seed — teacher session' });
  const teacherConv = teacher.id ?? teacher.conversation_id;
  console.log(`Teacher conversation: ${teacherConv}`);
  const standards = JSON.parse(readFileSync(join(ROOT, 'seed', 'standards.json'), 'utf8')).standards;
  const memoryIds = [];
  for (const s of standards) {
    const r = await mcp('memory_add', {
      text: s.text,
      conversation_id: teacherConv,
      agent_id: 'teacher:standardsync',
    });
    const id = r?.results?.[0]?.id ?? r?.id ?? null;
    memoryIds.push(id);
    console.log(`  memory ${s.id}: ${id} event=${r?.results?.[0]?.event ?? '?'}`);
  }

  // 2. Upload the 3 sample repo docs into the knowledge base.
  const docs = readdirSync(join(ROOT, 'seed', 'docs')).filter((f) => f.endsWith('.md')).sort();
  for (const f of docs) {
    const bytes = readFileSync(join(ROOT, 'seed', 'docs', f));
    await uploadDoc(teacherConv, f, bytes);
  }

  // 3. Promote the 8 memories to shared (collective) memory.
  const promoted = await mcp('memory_promote', {
    memory_ids: memoryIds,
    conversation_id: teacherConv,
    agent_id: 'teacher:standardsync',
  });
  console.log(`Promote: inserted=${JSON.stringify(promoted?.inserted_ids ?? promoted)} not_found=${JSON.stringify(promoted?.not_found_ids ?? [])}`);

  // 4. Verify: a FRESH coder conversation retrieves the teacher's memory.
  const coder = await mcp('conversation_create', { agent_id: 'coder:standardsync', title: 'StandardSync seed — verification' });
  const coderConv = coder.id ?? coder.conversation_id;
  const search = await mcp('memory_search', {
    query: 'how should money values be stored',
    conversation_id: coderConv,
    agent_id: 'coder:standardsync',
  });
  const hits = search?.results ?? search?.memories ?? (Array.isArray(search) ? search : []);
  console.log(`Verify memory_search: ${hits.length} hit(s)`);
  for (const h of hits.slice(0, 3)) {
    console.log(`  score=${h.score ?? h.relevance ?? '?'} agent=${h.meko_agent_id ?? h.agent_id ?? '?'} text=${(h.memory ?? h.text ?? '').slice(0, 90)}`);
  }
  const kb = await mcp('knowledgebase_search', {
    query: 'API retry policy',
    conversation_id: coderConv,
    agent_id: 'coder:standardsync',
    limit: 3,
  });
  const kbHits = kb?.results ?? (Array.isArray(kb) ? kb : []);
  console.log(`Verify knowledgebase_search: ${kbHits.length} hit(s)`);
  for (const h of kbHits.slice(0, 2)) {
    console.log(`  match=${h.match_type ?? '?'} doc=${h.document_id ?? '?'} chunk=${(h.chunk ?? h.content ?? h.text ?? '').slice(0, 90)}`);
  }

  // 5. Record one coder turn (best-effort: the exact turn shape is still being confirmed).
  try {
    const turn = await mcp('conversation_add_message', {
      conversation_id: coderConv,
      agent_id: 'coder:standardsync',
      input: 'How should money values be stored?',
      output: 'As integers in minor units (cents), never floats — per the shared team standard.',
      reasoning: 'Retrieved the money-integers standard from the shared datapack memory (score shown above) and applied it.',
    });
    console.log(`Coder turn recorded: ${JSON.stringify(turn).slice(0, 200)}`);
  } catch (e) {
    console.log(`Coder turn NOT recorded (shape to confirm): ${e.message}`);
  }

  const dp2 = await rest(`/datapacks/${DATAPACK_ID}`);
  console.log(`After seed: memories=${dp2.memory_count} knowledge=${dp2.knowledge_count} collective=${dp2.collective_memory_count}`);
  console.log('SEED DONE');
}

main().catch((e) => { console.error('SEED FAILED:', e.message); process.exit(1); });
