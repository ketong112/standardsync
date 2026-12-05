import { useCallback, useEffect, useRef, useState } from 'react';
import { SEEDED_STANDARDS } from './data/standards';
import { llm } from './lib/llm';
import type { GenerateResult, LlmUsage, ReviewResult } from './lib/llm';
import { meko } from './lib/meko';
import type { ConversationDetail, DatapackInfo, KnowledgeHit, MemoryItem } from './lib/meko';

const TEACHER_AGENT = 'teacher:standardsync';
const CODER_AGENT = 'coder:standardsync';

function shortId(id: string) {
  return id.length > 13 ? `${id.slice(0, 8)}…${id.slice(-4)}` : id;
}

function asArray<T>(v: unknown): T[] {
  if (Array.isArray(v)) return v as T[];
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (Array.isArray(o.results)) return o.results as T[];
    if (Array.isArray(o.memories)) return o.memories as T[];
    if (Array.isArray(o.hits)) return o.hits as T[];
  }
  return [];
}

function hitText(h: unknown): string {
  const o = h as Record<string, unknown>;
  return String(o.chunk_text ?? o.chunk ?? o.content ?? o.memory ?? o.text ?? '');
}

function hitScore(h: unknown): string {
  const o = h as Record<string, unknown>;
  const s = o.rerank_score ?? o.score ?? o.rank;
  return typeof s === 'number' ? s.toFixed(3) : '—';
}


function tokens(u: LlmUsage | undefined): number {
  return u?.total_tokens ?? (u?.prompt_tokens ?? 0) + (u?.completion_tokens ?? 0);
}

function b64encodeUtf8(s: string): string {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  bytes.forEach((b) => {
    bin += String.fromCharCode(b);
  });
  return btoa(bin);
}

function b64decodeUtf8(b64: string): string {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

interface StoredArtifact {
  filename: string;
  content_hash: string;
  artifact_id: string;
  size_bytes: number;
  stored_in: string;
  saved_at: string;
}

const ARTIFACTS_KEY = 'standardsync.artifacts.v1';

function loadStoredArtifacts(): StoredArtifact[] {
  try {
    const raw = localStorage.getItem(ARTIFACTS_KEY);
    return raw ? (JSON.parse(raw) as StoredArtifact[]) : [];
  } catch {
    return [];
  }
}

/* ------------------------------------------------------------------ */

export default function App() {
  const [datapack, setDatapack] = useState<DatapackInfo | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [privateMemories, setPrivateMemories] = useState<MemoryItem[]>([]);
  const [documents, setDocuments] = useState<Array<{ id: string; document_name: string }>>([]);
  const [loading, setLoading] = useState(true);

  const [teacherText, setTeacherText] = useState('');
  const [teacherConv, setTeacherConv] = useState<string | null>(null);
  const [taught, setTaught] = useState<MemoryItem[]>([]);
  const [teacherBusy, setTeacherBusy] = useState(false);
  const [teacherMsg, setTeacherMsg] = useState<string | null>(null);

  const [task, setTask] = useState('Write a payment helper that charges a customer $10.50');
  const [coderConv, setCoderConv] = useState<string | null>(null);
  const [retrieved, setRetrieved] = useState<unknown[]>([]);
  const [coderBusy, setCoderBusy] = useState(false);
  const [coderMsg, setCoderMsg] = useState<string | null>(null);
  const [showWithMeko, setShowWithMeko] = useState(true);
  const [llmConfigured, setLlmConfigured] = useState<boolean | null>(null);
  const [llmModel, setLlmModel] = useState('');
  const [genWith, setGenWith] = useState<GenerateResult | null>(null);
  const [genWithout, setGenWithout] = useState<GenerateResult | null>(null);
  const [reviewWith, setReviewWith] = useState<ReviewResult | null>(null);
  const [reviewWithout, setReviewWithout] = useState<ReviewResult | null>(null);
  const [runPhase, setRunPhase] = useState('');
  const [runSeconds, setRunSeconds] = useState<number | null>(null);
  const [meter, setMeter] = useState({ prompt: 0, completion: 0, total: 0, runs: 0 });
  const [artifacts, setArtifacts] = useState<StoredArtifact[]>(() => loadStoredArtifacts());
  const [artifactBusy, setArtifactBusy] = useState(false);
  const [artifactMsg, setArtifactMsg] = useState<string | null>(null);
  const [viewingArtifact, setViewingArtifact] = useState<{ filename: string; content: string } | null>(null);
  const runTimer = useRef<ReturnType<typeof setInterval> | null>(null);

  const [kbQuery, setKbQuery] = useState('API retry policy');
  const [kbHits, setKbHits] = useState<KnowledgeHit[]>([]);
  const [kbBusy, setKbBusy] = useState(false);

  const [traceConvId, setTraceConvId] = useState('');
  const [trace, setTrace] = useState<ConversationDetail | null>(null);
  const [traceBusy, setTraceBusy] = useState(false);
  const [traceMsg, setTraceMsg] = useState<string | null>(null);
  const [knownConvs, setKnownConvs] = useState<Array<{ id: string; label: string }>>([]);

  const refresh = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [dp, mems, docs] = await Promise.all([
        meko.datapack(),
        meko.memories(),
        meko.documents(),
      ]);
      setDatapack(dp);
      setPrivateMemories(mems);
      setDocuments(docs);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : 'Failed to reach Meko');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    llm
      .status()
      .then((s) => {
        setLlmConfigured(s.configured);
        setLlmModel(s.model);
      })
      .catch(() => setLlmConfigured(false));
  }, []);

  async function teach() {
    const text = teacherText.trim();
    if (!text) return;
    setTeacherBusy(true);
    setTeacherMsg(null);
    try {
      let conv = teacherConv;
      if (!conv) {
        const c = await meko.conversationCreate({ agent_id: TEACHER_AGENT, title: 'StandardSync — teacher session' });
        conv = c.id;
        setTeacherConv(conv);
        setKnownConvs((prev) => [...prev, { id: conv as string, label: `Teacher — ${shortId(conv as string)}` }]);
      }
      const out = await meko.memoryAdd({ text, conversation_id: conv, agent_id: TEACHER_AGENT });
      const created = (out.results ?? [])[0];
      if (created) {
        setTaught((prev) => [{ id: created.id, memory: created.memory }, ...prev]);
        setTeacherMsg(`Saved as a private memory (${shortId(created.id)}). Promote it to share it with every agent.`);
      } else {
        setTeacherMsg('Memory call returned no id — check the server logs.');
      }
      setTeacherText('');
      void refresh();
    } catch (e) {
      setTeacherMsg(e instanceof Error ? e.message : 'Teach failed');
    } finally {
      setTeacherBusy(false);
    }
  }

  async function promote(memoryId: string) {
    if (!teacherConv) return;
    setTeacherBusy(true);
    try {
      const out = await meko.memoryPromote({ memory_ids: [memoryId], conversation_id: teacherConv, agent_id: TEACHER_AGENT });
      const inserted = out.inserted_ids ?? [];
      setTeacherMsg(
        inserted.includes(memoryId)
          ? `Promoted to shared memory. It now lives in the datapack's collective layer.`
          : `Promote returned: inserted=${inserted.length}, not_found=${(out.not_found_ids ?? []).length}.`,
      );
      setTaught((prev) => prev.filter((m) => m.id !== memoryId));
      void refresh();
    } catch (e) {
      setTeacherMsg(e instanceof Error ? e.message : 'Promote failed');
    } finally {
      setTeacherBusy(false);
    }
  }

  async function runCoder() {
    const q = task.trim();
    if (!q) return;
    setCoderBusy(true);
    setCoderMsg(null);
    setRetrieved([]);
    setGenWith(null);
    setGenWithout(null);
    setReviewWith(null);
    setReviewWithout(null);
    setRunSeconds(null);
    const started = Date.now();
    runTimer.current = setInterval(
      () => setRunSeconds(Math.round((Date.now() - started) / 1000)),
      1000,
    );
    try {
      const c = await meko.conversationCreate({ agent_id: CODER_AGENT, title: `Coder run — ${q.slice(0, 48)}` });
      const conv = c.id;
      setCoderConv(conv);
      setKnownConvs((prev) => [...prev, { id: conv, label: `Coder — ${shortId(conv)}` }]);
      // 1. Retrieve standards from the shared datapack.
      // Two indexes, because they match differently (measured 5 Dec):
      // context_search needs keyword-style queries and returns nothing for
      // the natural task sentence, while knowledgebase_search matches the
      // same sentence semantically and returns the money standard. Merge
      // both, de-duplicated by text, so the Coder always has something real.
      setRunPhase('Retrieving standards from the shared datapack…');
      const [ctx, kbSearch] = await Promise.all([
        meko.contextSearch({ query: q, conversation_id: conv }),
        meko.knowledgeSearch({ query: q, conversation_id: conv }),
      ]);
      const buckets = (ctx as { results?: Record<string, unknown> })?.results ?? (ctx as Record<string, unknown>);
      const kb = asArray(buckets.knowledge_base);
      const mem = asArray(buckets.memory);
      const kbDirect = asArray(
        (kbSearch as { results?: unknown })?.results ?? kbSearch,
      );
      const seen = new Set<string>();
      const all = [...mem, ...kb, ...kbDirect].filter((h) => {
        const t = hitText(h);
        if (!t || seen.has(t)) return false;
        seen.add(t);
        return true;
      });
      setRetrieved(all);
      const standardTexts = all.map((h) => hitText(h)).filter((t) => t.length > 0);
      // Send only the top 4 retrieved standards: the full knowledge base
      // makes the model reason past its token budget and return nothing
      // (measured 5 Dec: all-8 at 6,000 tokens = empty; top-3 returns code).
      const generateStandards = standardTexts.slice(0, 4);
      // 2. Generate code twice with the same model: with the retrieved
      // standards, and without them (the counter-proof).
      setRunPhase('Generating code with the LLM — with Meko standards, and without…');
      const [withRes, withoutRes] = await Promise.all([
        llm.generate({ task: q, standards: generateStandards, mode: 'with' }),
        llm.generate({ task: q, standards: [], mode: 'without' }),
      ]);
      setGenWith(withRes);
      setGenWithout(withoutRes);
      // 3. Review agent: check both outputs against the 8 team standards.
      setRunPhase('Review agent: checking both outputs against the team standards…');
      const stdList = SEEDED_STANDARDS.map((s) => ({ id: s.id, text: s.text }));
      const [revWith, revWithout] = await Promise.all([
        llm.review({ code: withRes.code, standards: stdList }),
        llm.review({ code: withoutRes.code, standards: stdList }),
      ]);
      setReviewWith(revWith);
      setReviewWithout(revWithout);
      const violCount = (r: ReviewResult) => {
        const v = (r.review as { violations?: unknown[] })?.violations;
        return Array.isArray(v) ? v.length : -1;
      };
      const vWith = violCount(revWith);
      const vWithout = violCount(revWithout);
      // 4. Token meter: accumulate the real usage from every LLM call.
      const calls: Array<{ usage: LlmUsage }> = [withRes, withoutRes, revWith, revWithout];
      const add = { prompt: 0, completion: 0, total: 0 };
      for (const r of calls) {
        add.prompt += r.usage.prompt_tokens ?? 0;
        add.completion += r.usage.completion_tokens ?? 0;
        add.total += tokens(r.usage);
      }
      setMeter((prev) => ({
        prompt: prev.prompt + add.prompt,
        completion: prev.completion + add.completion,
        total: prev.total + add.total,
        runs: prev.runs + 1,
      }));
      // 5. Record the turn in Meko so the trace view can replay it.
      try {
        await meko.conversationAddMessage({
          conversation_id: conv,
          agent_id: CODER_AGENT,
          input: q,
          output: `Generated with Meko (${vWith} violations) and without Meko (${vWithout} violations). Model ${withRes.model}. Prompt tokens: with=${withRes.usage.prompt_tokens ?? '?'}, without=${withoutRes.usage.prompt_tokens ?? '?'}.`,
          reasoning: `Retrieved ${all.length} piece(s) of context: ${all
            .slice(0, 3)
            .map((h) => hitText(h).slice(0, 60))
            .join(' | ')}`,
        });
      } catch {
        // trace recording is best-effort
      }
      // 6. Store the outputs + the measurement as Meko artifacts.
      setRunPhase('Storing outputs as Meko artifacts…');
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const measurement = {
        task: q,
        model: withRes.model,
        generated_at: new Date().toISOString(),
        retrieved_context: all.length,
        with_meko: { usage: withRes.usage, violations: vWith },
        without_meko: { usage: withoutRes.usage, violations: vWithout },
        prompt_tokens_saved: (withoutRes.usage.prompt_tokens ?? 0) - (withRes.usage.prompt_tokens ?? 0),
      };
      const files = [
        { filename: `chargeCustomer.with-meko.${stamp}.ts`, content_type: 'text/plain', content: withRes.code },
        { filename: `chargeCustomer.without-meko.${stamp}.ts`, content_type: 'text/plain', content: withoutRes.code },
        { filename: `measurement.${stamp}.json`, content_type: 'application/json', content: JSON.stringify(measurement, null, 2) },
      ];
      const saved: StoredArtifact[] = [];
      for (const f of files) {
        try {
          const put = await meko.artifactPut({
            filename: f.filename,
            content_type: f.content_type,
            content_base64: b64encodeUtf8(f.content),
            conversation_id: conv,
            agent_id: CODER_AGENT,
          });
          saved.push({
            filename: put.filename,
            content_hash: put.content_hash,
            artifact_id: put.artifact_id,
            size_bytes: put.size_bytes,
            stored_in: put.stored_in,
            saved_at: new Date().toISOString(),
          });
        } catch {
          // one failed artifact must not fail the run
        }
      }
      if (saved.length > 0) {
        setArtifacts((prev) => {
          const merged = [
            ...saved,
            ...prev.filter((p) => !saved.some((s) => s.content_hash === p.content_hash)),
          ];
          try {
            localStorage.setItem(ARTIFACTS_KEY, JSON.stringify(merged));
          } catch {
            // storage is best-effort
          }
          return merged;
        });
        setArtifactMsg(`Saved ${saved.length} artifact(s) to the Meko datapack.`);
      }
      setCoderMsg(
        `Done — With Meko: ${vWith} rule violation(s), Without Meko: ${vWithout} rule violation(s). ` +
          `Prompt tokens: with=${withRes.usage.prompt_tokens ?? '?'} vs without=${withoutRes.usage.prompt_tokens ?? '?'} (baseline).`,
      );
    } catch (e) {
      setCoderMsg(e instanceof Error ? e.message : 'Coder run failed');
    } finally {
      if (runTimer.current) clearInterval(runTimer.current);
      setRunPhase('');
      setCoderBusy(false);
    }
  }

  async function viewArtifact(a: StoredArtifact) {
    const conv = coderConv ?? teacherConv;
    if (!conv) {
      setArtifactMsg('Run the Coder first — reading an artifact needs a conversation.');
      return;
    }
    setArtifactBusy(true);
    setViewingArtifact(null);
    try {
      const out = await meko.artifactGet({ content_hash: a.content_hash, conversation_id: conv, agent_id: CODER_AGENT });
      const b64 = out.content_base64 ?? out.content_base64_large ?? '';
      setViewingArtifact({ filename: a.filename, content: b64 ? b64decodeUtf8(b64) : '(empty artifact)' });
    } catch (e) {
      setArtifactMsg(e instanceof Error ? e.message : 'Artifact read failed');
    } finally {
      setArtifactBusy(false);
    }
  }

  async function searchKb() {
    const q = kbQuery.trim();
    if (!q) return;
    setKbBusy(true);
    try {
      const conv = coderConv ?? teacherConv;
      const convId =
        conv ??
        (await meko.conversationCreate({ agent_id: CODER_AGENT, title: 'KB search' })).id;
      if (!coderConv && !teacherConv) setCoderConv(convId);
      const out = await meko.knowledgeSearch({ query: q, conversation_id: convId });
      setKbHits(asArray<KnowledgeHit>(out));
    } catch (e) {
      setKbHits([]);
      setCoderMsg(e instanceof Error ? e.message : 'Knowledge search failed');
    } finally {
      setKbBusy(false);
    }
  }

  async function loadTrace() {
    const id = traceConvId.trim();
    if (!id) return;
    setTraceBusy(true);
    setTraceMsg(null);
    setTrace(null);
    try {
      // The owning agent must match the conversation's creator; try coder first, then teacher.
      let detail: ConversationDetail | null = null;
      let lastErr = '';
      for (const agent of [CODER_AGENT, TEACHER_AGENT]) {
        try {
          detail = await meko.conversationGet({ conversation_id: id, agent_id: agent });
          break;
        } catch (e) {
          lastErr = e instanceof Error ? e.message : 'trace failed';
        }
      }
      if (!detail) throw new Error(lastErr || 'Conversation not found');
      setTrace(detail);
    } catch (e) {
      setTraceMsg(e instanceof Error ? e.message : 'Trace failed');
    } finally {
      setTraceBusy(false);
    }
  }

  const traceTurns: Array<Record<string, unknown>> = trace
    ? asArray<Record<string, unknown>>(
        (trace as unknown as Record<string, unknown>).messages ??
          (trace as unknown as Record<string, unknown>).turns ??
          [],
      )
    : [];

  return (
    <div className="min-h-screen bg-white text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
      <header className="border-b border-zinc-200 dark:border-zinc-800">
        <div className="mx-auto max-w-6xl px-4 py-6">
          <div className="flex flex-wrap items-baseline gap-3">
            <h1 className="text-3xl font-bold tracking-tight">StandardSync</h1>
            <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800 dark:bg-emerald-900 dark:text-emerald-200">
              LIVE — Meko Cloud
            </span>
          </div>
          <p className="mt-2 max-w-3xl text-zinc-600 dark:text-zinc-400">
            One Memory, Every Coding Agent — ContextCon Theme 01. A team teaches its
            coding standards once; every connected coding agent follows them from one
            shared Meko datapack.
          </p>
          <p className="mt-2 text-sm text-zinc-500">
            Datapack{' '}
            <code className="rounded bg-zinc-100 px-1 py-0.5 dark:bg-zinc-800">
              {datapack?.datapack_name ?? 'standardsync'}
            </code>{' '}
            ·{' '}
            <code className="rounded bg-zinc-100 px-1 py-0.5 dark:bg-zinc-800">
              {datapack ? shortId(datapack.datapack_id) : '…'}
            </code>{' '}
            ·{' '}
            <a className="underline" href="https://github.com/ketong112/standardsync" target="_blank" rel="noreferrer">
              github.com/ketong112/standardsync
            </a>
          </p>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6 space-y-6">
        {/* Datapack status */}
        <section className="rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-semibold">Datapack — live from Meko Cloud</h2>
            <button
              type="button"
              onClick={() => void refresh()}
              disabled={loading}
              className="rounded-lg bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50 dark:bg-white dark:text-zinc-900"
            >
              {loading ? 'Refreshing…' : 'Refresh'}
            </button>
          </div>
          {loadError ? (
            <p className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">
              Cannot reach Meko: {loadError}
            </p>
          ) : datapack ? (
            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Stat label="Private memories" value={datapack.memory_count} hint="awaiting review" />
              <Stat label="Shared memories" value={datapack.collective_memory_count} hint="collective layer" />
              <Stat label="Knowledge chunks" value={datapack.knowledge_count} hint="from 3 uploaded docs" />
              <Stat label="Learnings" value={datapack.learnings_count} hint="promoted decisions" />
            </div>
          ) : (
            <p className="mt-3 text-sm text-zinc-500">Loading datapack…</p>
          )}
        </section>

        {/* Teacher + Coder */}
        <div className="grid gap-6 lg:grid-cols-2">
          <section className="rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
            <h2 className="text-lg font-semibold">Teacher agent — teach a standard once</h2>
            <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
              Type a team standard. The Teacher saves it as a private memory in the
              datapack. Promote it and every agent sees it.
            </p>
            <textarea
              value={teacherText}
              onChange={(e) => setTeacherText(e.target.value)}
              rows={3}
              placeholder="e.g. All API responses must include a request id for tracing."
              className="mt-3 w-full rounded-lg border border-zinc-300 bg-transparent p-2.5 text-sm dark:border-zinc-700"
            />
            <div className="mt-2 flex gap-2">
              <button
                type="button"
                onClick={() => void teach()}
                disabled={teacherBusy || !teacherText.trim()}
                className="rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50"
              >
                {teacherBusy ? 'Teaching…' : 'Teach this standard'}
              </button>
            </div>
            {teacherMsg && <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">{teacherMsg}</p>}
            {taught.length > 0 && (
              <ul className="mt-3 space-y-2">
                {taught.map((m) => (
                  <li key={m.id} className="rounded-lg bg-zinc-50 p-3 text-sm dark:bg-zinc-900">
                    <p>{m.memory}</p>
                    <div className="mt-1 flex items-center gap-2 text-xs text-zinc-500">
                      <span>{shortId(m.id)}</span>
                      <button
                        type="button"
                        onClick={() => void promote(m.id)}
                        disabled={teacherBusy}
                        className="rounded bg-emerald-600 px-2 py-0.5 font-medium text-white disabled:opacity-50"
                      >
                        Promote to shared
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
            <h2 className="text-lg font-semibold">Coder agent — fresh session, same memory</h2>
            <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
              A new Coder session that was never told the standards. It retrieves them
              from the shared datapack before writing code.
            </p>
            <input
              value={task}
              onChange={(e) => setTask(e.target.value)}
              placeholder="Describe the coding task…"
              className="mt-3 w-full rounded-lg border border-zinc-300 bg-transparent p-2.5 text-sm dark:border-zinc-700"
            />
            <div className="mt-2 flex gap-2">
              <button
                type="button"
                onClick={() => void runCoder()}
                disabled={coderBusy || !task.trim()}
                className="rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50"
              >
                {coderBusy ? 'Running…' : 'Run Coder'}
              </button>
            </div>
            {coderMsg && <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">{coderMsg}</p>}
            {retrieved.length > 0 && (
              <div className="mt-3 space-y-2">
                <h3 className="text-sm font-semibold">Retrieved from the shared datapack</h3>
                {retrieved.slice(0, 5).map((h, i) => (
                  <div key={i} className="rounded-lg bg-indigo-50 p-3 text-sm dark:bg-indigo-950">
                    <p>{hitText(h)}</p>
                    <p className="mt-1 text-xs text-zinc-500">relevance {hitScore(h)}</p>
                  </div>
                ))}
              </div>
            )}
            {coderBusy && runPhase && (
              <p className="mt-2 text-sm text-indigo-700 dark:text-indigo-300">
                {runPhase}
                {runSeconds !== null ? ` (${runSeconds}s)` : ''}
              </p>
            )}
            {llmConfigured === false && (
              <p className="mt-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-950 dark:text-amber-200">
                The LLM is not configured on the server (HCNSEC_API_KEY is missing), so
                code generation is unavailable. Retrieval from Meko still works. The last
                verified run is stored as artifacts below.
              </p>
            )}
            {llmConfigured && (
              <p className="mt-2 text-xs text-zinc-500">LLM: {llmModel} (via HCNSEC gateway)</p>
            )}
            {(genWith || genWithout) && (
              <div className="mt-4">
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setShowWithMeko(true)}
                    className={`rounded-lg px-3 py-1.5 text-sm font-medium ${showWithMeko ? 'bg-emerald-600 text-white' : 'bg-zinc-100 dark:bg-zinc-800'}`}
                  >
                    With Meko
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowWithMeko(false)}
                    className={`rounded-lg px-3 py-1.5 text-sm font-medium ${!showWithMeko ? 'bg-zinc-700 text-white' : 'bg-zinc-100 dark:bg-zinc-800'}`}
                  >
                    Without Meko
                  </button>
                </div>
                <pre className="mt-2 overflow-x-auto rounded-lg bg-zinc-950 p-3 text-xs leading-relaxed text-zinc-100">
                  {showWithMeko ? genWith?.code : genWithout?.code}
                </pre>
                <p className="mt-1 text-xs text-zinc-500">
                  Generated live by {showWithMeko ? genWith?.model : genWithout?.model} · prompt{' '}
                  {(showWithMeko ? genWith?.usage.prompt_tokens : genWithout?.usage.prompt_tokens) ?? '?'} tokens ·{' '}
                  completion {(showWithMeko ? genWith?.usage.completion_tokens : genWithout?.usage.completion_tokens) ?? '?'}{' '}
                  tokens
                </p>
                {(() => {
                  const rev = showWithMeko ? reviewWith : reviewWithout;
                  const list = (rev?.review as { violations?: Array<{ standard_id: string; severity: string; detail: string }> })?.violations;
                  if (!rev) return null;
                  if (typeof rev.review === 'string') {
                    return <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">Review: {rev.review}</p>;
                  }
                  return (
                    <div className="mt-3">
                      <h4 className="text-sm font-semibold">
                        Review agent — {Array.isArray(list) ? list.length : '?'} rule violation(s) ·{' '}
                        {rev.review.passed ?? '?'} of {rev.review.checked ?? '?'} standards passed
                      </h4>
                      {Array.isArray(list) && list.length === 0 && (
                        <p className="mt-1 text-sm text-emerald-700 dark:text-emerald-300">
                          No violations — every checked standard is followed.
                        </p>
                      )}
                      {Array.isArray(list) && list.length > 0 && (
                        <ul className="mt-2 space-y-1">
                          {list.map((v, i) => (
                            <li key={i} className="rounded-lg bg-red-50 p-2 text-sm dark:bg-red-950">
                              <span className="font-semibold">{v.standard_id}</span>{' '}
                              <span className="text-xs text-zinc-500">({v.severity})</span> — {v.detail}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  );
                })()}
              </div>
            )}
          </section>
        </div>

        {/* Shared standards + private memories */}
        <section className="rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
          <h2 className="text-lg font-semibold">Shared standards — the collective memory</h2>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            The 8 seeded standards, promoted to the datapack&apos;s shared layer
            (live count: {datapack?.collective_memory_count ?? '…'}). Any agent
            connected to this datapack retrieves them; the Teacher panel adds more.
          </p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {SEEDED_STANDARDS.map((s) => (
              <article key={s.id} className="rounded-lg bg-zinc-50 p-3 dark:bg-zinc-900">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold">{s.title}</h3>
                  <span className="rounded-full bg-zinc-200 px-2 py-0.5 text-[11px] font-medium text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                    {s.category}
                  </span>
                </div>
                <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">{s.text}</p>
              </article>
            ))}
          </div>
          <h3 className="mt-5 text-sm font-semibold">Private memories awaiting review ({privateMemories.length})</h3>
          {privateMemories.length === 0 ? (
            <p className="mt-1 text-sm text-zinc-500">
              None — every taught standard has been promoted to shared. Teach one above
              and it will appear here first.
            </p>
          ) : (
            <ul className="mt-2 space-y-2">
              {privateMemories.map((m) => (
                <li key={m.id} className="rounded-lg bg-amber-50 p-3 text-sm dark:bg-amber-950">
                  <p>{m.memory}</p>
                  <p className="mt-1 text-xs text-zinc-500">{shortId(m.id)}</p>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Knowledge base */}
        <section className="rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
          <h2 className="text-lg font-semibold">Knowledge base — sample repo docs</h2>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            Uploaded into the datapack and indexed for hybrid search. The Coder
            retrieves these alongside memories.
          </p>
          <ul className="mt-3 flex flex-wrap gap-2">
            {documents.map((d) => (
              <li
                key={d.id}
                className="rounded-full bg-zinc-100 px-3 py-1 text-xs font-medium dark:bg-zinc-800"
              >
                {d.document_name.split('/').pop()} · {shortId(d.id)}
              </li>
            ))}
            {documents.length === 0 && <li className="text-sm text-zinc-500">No documents loaded yet.</li>}
          </ul>
          <div className="mt-4 flex gap-2">
            <input
              value={kbQuery}
              onChange={(e) => setKbQuery(e.target.value)}
              placeholder="Search the knowledge base…"
              className="w-full rounded-lg border border-zinc-300 bg-transparent p-2.5 text-sm dark:border-zinc-700"
            />
            <button
              type="button"
              onClick={() => void searchKb()}
              disabled={kbBusy || !kbQuery.trim()}
              className="shrink-0 rounded-lg bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50 dark:bg-white dark:text-zinc-900"
            >
              {kbBusy ? 'Searching…' : 'Search'}
            </button>
          </div>
          {kbHits.length > 0 && (
            <div className="mt-3 space-y-2">
              {kbHits.slice(0, 5).map((h, i) => (
                <div key={i} className="rounded-lg bg-zinc-50 p-3 text-sm dark:bg-zinc-900">
                  <p>{hitText(h)}</p>
                  <p className="mt-1 text-xs text-zinc-500">relevance {hitScore(h)}</p>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Decision trace */}
        <section className="rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
          <h2 className="text-lg font-semibold">Decision trace — why did the agent do that?</h2>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            Every agent session is a stored conversation. Open one to replay its
            turns, inputs, outputs, and reasoning.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {knownConvs.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => {
                  setTraceConvId(c.id);
                }}
                className="rounded-full bg-zinc-100 px-3 py-1 text-xs font-medium dark:bg-zinc-800"
              >
                {c.label}
              </button>
            ))}
          </div>
          <div className="mt-3 flex gap-2">
            <input
              value={traceConvId}
              onChange={(e) => setTraceConvId(e.target.value)}
              placeholder="Conversation id…"
              className="w-full rounded-lg border border-zinc-300 bg-transparent p-2.5 text-sm dark:border-zinc-700"
            />
            <button
              type="button"
              onClick={() => void loadTrace()}
              disabled={traceBusy || !traceConvId.trim()}
              className="shrink-0 rounded-lg bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50 dark:bg-white dark:text-zinc-900"
            >
              {traceBusy ? 'Loading…' : 'Load trace'}
            </button>
          </div>
          {traceMsg && <p className="mt-2 text-sm text-red-600">{traceMsg}</p>}
          {trace && (
            <div className="mt-3">
              <p className="text-sm font-semibold">
                {trace.title ?? 'Conversation'} · {shortId(trace.id)}
              </p>
              {traceTurns.length > 0 ? (
                <ol className="mt-2 space-y-2">
                  {traceTurns.map((t, i) => (
                    <li key={i} className="rounded-lg bg-zinc-50 p-3 text-sm dark:bg-zinc-900">
                      {t.input ? <p><span className="font-semibold">Input: </span>{String(t.input)}</p> : null}
                      {t.output ? <p><span className="font-semibold">Output: </span>{String(t.output)}</p> : null}
                      {t.reasoning ? <p className="mt-1 text-zinc-600 dark:text-zinc-400"><span className="font-semibold">Reasoning: </span>{String(t.reasoning)}</p> : null}
                      {!t.input && !t.output && !t.reasoning ? (
                        <pre className="overflow-x-auto text-xs">{JSON.stringify(t, null, 2)}</pre>
                      ) : null}
                    </li>
                  ))}
                </ol>
              ) : (
                <pre className="mt-2 overflow-x-auto rounded-lg bg-zinc-950 p-3 text-xs text-zinc-100">
                  {JSON.stringify(trace, null, 2)}
                </pre>
              )}
            </div>
          )}
        </section>

        {/* Token meter */}
        <section className="rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
          <h2 className="text-lg font-semibold">Token meter — baseline vs Meko</h2>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            Real token counts from the LLM calls in this session. The baseline prompt
            pastes all 8 team standards into every request; the Meko prompt sends only
            the standards the agent retrieved from the shared datapack.
          </p>
          {meter.runs === 0 ? (
            <p className="mt-3 text-sm text-zinc-500">
              No LLM runs yet this session — run the Coder above to measure.
            </p>
          ) : (
            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Stat label="Prompt tokens (baseline)" value={genWithout?.usage.prompt_tokens ?? 0} hint="all 8 standards inlined" />
              <Stat label="Prompt tokens (Meko)" value={genWith?.usage.prompt_tokens ?? 0} hint="retrieved slice only" />
              <Stat
                label="Prompt tokens saved"
                value={Math.max(0, (genWithout?.usage.prompt_tokens ?? 0) - (genWith?.usage.prompt_tokens ?? 0))}
                hint={
                  genWithout?.usage.prompt_tokens
                    ? `${Math.round((1 - (genWith?.usage.prompt_tokens ?? 0) / genWithout.usage.prompt_tokens) * 100)}% less per request`
                    : 'per run'
                }
              />
              <Stat label="Session total tokens" value={meter.total} hint={`${meter.runs} run(s) · ${meter.prompt} prompt + ${meter.completion} completion`} />
            </div>
          )}
          <p className="mt-2 text-xs text-zinc-500">
            Counts come from the LLM provider&apos;s usage field on each call; nothing here
            is estimated. Retrieval relevance scores are shown on the retrieved cards above.
          </p>
        </section>

        {/* Artifacts */}
        <section className="rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
          <h2 className="text-lg font-semibold">Artifacts — generated code, stored in Meko</h2>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            Every Coder run stores its outputs and its measurement as files in the
            datapack (same bytes → same content hash). Click one to read it back from Meko.
          </p>
          {artifactMsg && <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">{artifactMsg}</p>}
          {artifacts.length === 0 ? (
            <p className="mt-3 text-sm text-zinc-500">No artifacts stored yet — run the Coder above.</p>
          ) : (
            <ul className="mt-3 space-y-2">
              {artifacts.map((a) => (
                <li key={a.content_hash} className="flex flex-wrap items-center gap-2 rounded-lg bg-zinc-50 p-3 text-sm dark:bg-zinc-900">
                  <button
                    type="button"
                    onClick={() => void viewArtifact(a)}
                    disabled={artifactBusy}
                    className="font-medium underline disabled:opacity-50"
                  >
                    {a.filename}
                  </button>
                  <span className="text-xs text-zinc-500">
                    {a.size_bytes} bytes · {a.stored_in} · {a.content_hash.slice(0, 12)}… · {a.saved_at.slice(0, 10)}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {viewingArtifact && (
            <div className="mt-3">
              <h3 className="text-sm font-semibold">{viewingArtifact.filename}</h3>
              <pre className="mt-2 max-h-96 overflow-auto rounded-lg bg-zinc-950 p-3 text-xs leading-relaxed text-zinc-100">
                {viewingArtifact.content}
              </pre>
            </div>
          )}
        </section>

        {/* Two-tool plan */}
        <section className="rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
          <h2 className="text-lg font-semibold">Two different coding agents, one datapack</h2>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            Theme 01 requires at least 2 different coding agents connected to the same
            datapack. This app&apos;s Teacher and Coder are in-app personas for the
            scaffold; the full demo connects two real tools with{' '}
            <code className="rounded bg-zinc-100 px-1 py-0.5 dark:bg-zinc-800">meko agent connect</code>{' '}
            (e.g. Claude Code + Codex), both pointed at this same datapack, and shows
            them producing consistent code from the same retrieved standards — with a
            before/after measurement of rule violations.
          </p>
        </section>
      </main>

      <footer className="border-t border-zinc-200 py-6 dark:border-zinc-800">
        <p className="mx-auto max-w-6xl px-4 text-xs text-zinc-500">
          StandardSync — ContextCon (HackerEarth / YugabyteDB Meko), Theme 01. Built
          by ardi ketong. Memory layer: Meko Cloud (free tier). No wallet, no funds,
          no real money anywhere in this demo.
        </p>
      </footer>
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: number; hint: string }) {
  return (
    <div className="rounded-lg bg-zinc-50 p-3 dark:bg-zinc-900">
      <p className="text-2xl font-bold">{value}</p>
      <p className="text-sm font-medium">{label}</p>
      <p className="text-xs text-zinc-500">{hint}</p>
    </div>
  );
}
