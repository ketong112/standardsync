// Client-side wrapper for the /api/meko serverless proxy.
// The browser never sees the Meko API key — it lives in the server env only.

export interface DatapackInfo {
  datapack_id: string;
  datapack_name: string;
  datapack_owner_name?: string;
  memory_count: number;
  knowledge_count: number;
  learnings_count: number;
  collective_memory_count: number;
  created_at?: string;
}

export interface MemoryItem {
  id: string;
  memory: string;
  score?: number;
  agent_id?: string;
  datapack_id?: string;
  promoted?: boolean;
  created_at?: string;
  metadata?: Record<string, unknown>;
}

export interface KnowledgeHit {
  document_id?: string;
  chunk?: string;
  content?: string;
  score?: number;
  match_type?: string;
}

export interface ConversationTurn {
  role?: string;
  input?: string;
  output?: string;
  reasoning?: string;
  created_at?: string;
}

export interface ConversationDetail {
  id: string;
  agent_id?: string;
  title?: string;
  messages?: ConversationTurn[];
  turns?: ConversationTurn[];
}

async function request<T>(op: string, args: Record<string, unknown> = {}): Promise<T> {
  // GET-only: POST hangs on this Vercel Node function (see api/meko.ts),
  // so every op — reads and writes — goes through a GET with JSON args.
  const qs = new URLSearchParams({ op, args: JSON.stringify(args) });
  const res = await fetch(`/api/meko?${qs.toString()}`);
  const body = (await res.json()) as { data?: T; error?: string };
  if (!res.ok) throw new Error(body.error ?? `Meko request failed (${op})`);
  return body.data as T;
}

async function get<T>(op: string): Promise<T> {
  const res = await fetch(`/api/meko?op=${encodeURIComponent(op)}`);
  const body = (await res.json()) as { data?: T; error?: string };
  if (!res.ok) throw new Error(body.error ?? `Meko request failed (${op})`);
  return body.data as T;
}

export const meko = {
  datapack: () => get<DatapackInfo>('datapack'),
  memories: () => get<MemoryItem[]>('memories'),
  documents: () =>
    get<Array<{ id: string; document_name: string }>>('documents'),
  memoryAdd: (args: { text: string; conversation_id: string; agent_id: string }) =>
    request<{ results?: Array<{ id: string; memory: string; event: string }> }>('memory_add', args),
  memorySearch: (args: { query: string; conversation_id: string; agent_id: string }) =>
    request<MemoryItem[] | { results?: MemoryItem[] }>('memory_search', args),
  memoryPromote: (args: { memory_ids: string[]; conversation_id: string; agent_id: string }) =>
    request<{ inserted_ids?: string[]; not_found_ids?: string[] }>('memory_promote', args),
  knowledgeSearch: (args: { query: string; conversation_id: string }) =>
    request<KnowledgeHit[] | { results?: KnowledgeHit[] }>('knowledge_search', args),
  contextSearch: (args: { query: string; conversation_id: string }) =>
    request<unknown>('context_search', args),
  conversationCreate: (args: { agent_id: string; title?: string }) =>
    request<{ id: string }>('conversation_create', args),
  conversationAddMessage: (args: {
    conversation_id: string;
    agent_id: string;
    input: string;
    output: string;
    reasoning?: string;
  }) => request<{ status?: string; message_id?: string }>('conversation_add_message', args),
  conversationGet: (args: { conversation_id: string; agent_id: string }) =>
    request<ConversationDetail>('conversation_get', args),
  artifactPut: (args: {
    filename: string;
    content_type: string;
    content_base64: string;
    conversation_id: string;
    agent_id: string;
  }) =>
    request<{ artifact_id: string; content_hash: string; filename: string; size_bytes: number; stored_in: string }>(
      'artifact_put',
      args,
    ),
  artifactGet: (args: { content_hash: string; conversation_id: string; agent_id: string }) =>
    request<{
      artifact_id: string;
      content_hash: string;
      filename: string;
      content_base64?: string;
      content_base64_large?: string;
    }>('artifact_get', args),
};
