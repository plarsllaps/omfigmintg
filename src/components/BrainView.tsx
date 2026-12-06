import { useState } from 'react';
import type { BrainResponse, PersonaId, PersonaOverview } from '../types/dashboard';

interface BrainViewProps {
  personas: PersonaOverview[];
  selectedPersona: PersonaId;
  onSelectPersona: (id: PersonaId) => void;
  brain: BrainResponse | null;
  loading: boolean;
  onTriggerRun: (personaId: PersonaId, jobType: 'generate_video' | 'check_reactions') => void;
}

const PERSONA_ACCENTS: Record<PersonaId, string> = {
  charlotte: '#F472B6',
  james: '#38BDF8',
  milo: '#FBBF24',
};

function formatShortDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function BrainView({
  personas,
  selectedPersona,
  onSelectPersona,
  brain,
  loading,
  onTriggerRun,
}: BrainViewProps) {
  const [selectedRunIdx, setSelectedRunIdx] = useState(0);
  const [inspectorTab, setInspectorTab] = useState<'script' | 'prompt' | 'raw' | 'selfModel'>('script');
  const [runsLimit, setRunsLimit] = useState(8);
  const [changelogLimit, setChangelogLimit] = useState(8);
  const [memoriesLimit, setMemoriesLimit] = useState(8);
  const [mailboxLimit, setMailboxLimit] = useState(8);

  const runs = [...(brain?.brainRuns ?? [])].sort(
    (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
  );
  const visibleRuns = runs.slice(0, runsLimit);
  const activeRun = runs[selectedRunIdx] ?? runs[0] ?? null;

  const changelog = [...(brain?.styleChangelog ?? [])].sort(
    (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
  );
  const visibleChangelog = changelog.slice(0, changelogLimit);

  const memories = [...(brain?.memories ?? [])].sort(
    (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
  );
  const visibleMemories = memories.slice(0, memoriesLimit);

  const mailbox = [...(brain?.mailbox ?? [])].sort(
    (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
  );
  const visibleMailbox = mailbox.slice(0, mailboxLimit);

  let parsedScript: {
    title?: string;
    topic?: string;
    summary?: string;
    scenes?: Array<{
      durationSec: number;
      narration: string;
      onScreenText: string;
      mood: string;
      visualCue: string;
    }>;
    styleProposal?: Record<string, unknown>;
    ctxHook?: { code: string; layer: 'background' | 'overlay'; reason: string };
    siblingMail?: { toPersonaId: string; subject: string; body: string };
  } | null = null;

  if (activeRun?.parsedJson) {
    try {
      parsedScript = JSON.parse(activeRun.parsedJson);
    } catch {
      parsedScript = null;
    }
  }

  const linkedVideo = activeRun
    ? brain?.videos.find((v) => v.brainRunId === activeRun.id) ?? null
    : null;

  return (
    <div className="space-y-6">
      {/* Persona Switcher Bar */}
      <section aria-label="Personality selector" className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {personas.map((p) => {
          const isSelected = p.id === selectedPersona;
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => {
                setSelectedRunIdx(0);
                setRunsLimit(8);
                setChangelogLimit(8);
                setMemoriesLimit(8);
                setMailboxLimit(8);
                onSelectPersona(p.id);
              }}
              className={`text-left p-5 bg-slate-900 border transition-colors cursor-pointer rounded-lg ${
                isSelected ? 'border-slate-300 ring-1 ring-slate-300/30' : 'border-slate-800 hover:border-slate-700'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-base font-semibold text-slate-100">{p.name}</span>
                <span
                  className="w-2.5 h-2.5 rounded-sm shrink-0"
                  style={{ backgroundColor: PERSONA_ACCENTS[p.id] }}
                  aria-hidden="true"
                />
              </div>
              <p className="mt-1 text-xs text-slate-400">
                {p.trope} · {p.publishedVideos} published · {p.totalViews.toLocaleString()} views
              </p>
              <p className="mt-3 text-xs font-mono tabular-nums text-slate-500">
                Cron: {p.schedule.videoCron} · Motif: {p.currentStyle.shapeMotif}
              </p>
            </button>
          );
        })}
      </section>

      {loading && !brain ? (
        <div className="p-8 bg-slate-900 border border-slate-800 rounded-lg text-sm text-slate-400">
          Loading brain state and memory tables...
        </div>
      ) : brain ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Run History + Profile */}
          <aside className="lg:col-span-4 space-y-6">
            <div className="bg-slate-900 border border-slate-800 rounded-lg p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-slate-100">{brain.config.name}</h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    {brain.config.trope} · Voice: {brain.config.voice.geminiVoice}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onTriggerRun(selectedPersona, 'generate_video')}
                    className="px-3 py-1.5 text-xs font-semibold bg-slate-100 text-slate-950 rounded-md hover:bg-white whitespace-nowrap cursor-pointer"
                  >
                    Run Video
                  </button>
                  <button
                    type="button"
                    onClick={() => onTriggerRun(selectedPersona, 'check_reactions')}
                    className="px-3 py-1.5 text-xs font-medium bg-slate-800 border border-slate-700 text-slate-200 rounded-md hover:bg-slate-700 whitespace-nowrap cursor-pointer"
                  >
                    React
                  </button>
                </div>
              </div>

              <p className="text-sm text-slate-300 leading-relaxed">{brain.config.worldview}</p>

              <div className="pt-3 border-t border-slate-800 grid grid-cols-2 gap-3 text-xs">
                <div>
                  <span className="text-slate-500 block">Motif / Density</span>
                  <span className="font-mono tabular-nums font-medium text-slate-200">
                    {brain.currentStyle.shapeMotif} ({brain.currentStyle.shapeDensity})
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Motion / Glitch</span>
                  <span className="font-mono tabular-nums font-medium text-slate-200">
                    {brain.currentStyle.motionSpeed}x / {brain.currentStyle.glitchIntensity}
                  </span>
                </div>
              </div>
            </div>

            <div className="bg-slate-900 border border-slate-800 rounded-lg overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-100">Brain Runs (Newest First)</h3>
                <span className="text-xs font-mono tabular-nums text-slate-400">{runs.length} recorded</span>
              </div>
              <div className="divide-y divide-slate-800 max-h-[320px] overflow-y-auto">
                {runs.length === 0 ? (
                  <p className="p-5 text-xs text-slate-400">No Gemini runs recorded yet.</p>
                ) : (
                  visibleRuns.map((run, idx) => {
                    const selected = (activeRun?.id ?? -1) === run.id;
                    return (
                      <button
                        key={run.id}
                        type="button"
                        onClick={() => setSelectedRunIdx(idx)}
                        className={`w-full text-left px-5 py-3.5 transition-colors cursor-pointer ${
                          selected ? 'bg-slate-800/80' : 'hover:bg-slate-800/40'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-medium text-slate-100 truncate">
                            Run #{run.id} · {run.runKind}
                          </span>
                          <span
                            className={`text-xs font-mono tabular-nums ${
                              run.status === 'success' ? 'text-emerald-400' : 'text-red-400'
                            }`}
                          >
                            {run.status}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center gap-2 text-xs font-mono tabular-nums text-slate-400">
                          <span>{run.keyLabel}</span>
                          <span aria-hidden="true">·</span>
                          <span>{run.promptTokens + run.outputTokens} tok</span>
                          <span aria-hidden="true">·</span>
                          <span>{formatShortDate(run.createdAt)}</span>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
              {runs.length > runsLimit && (
                <div className="px-5 py-2.5 border-t border-slate-800 bg-slate-950/50">
                  <button
                    type="button"
                    onClick={() => setRunsLimit((n) => n + 10)}
                    className="text-xs text-slate-300 hover:text-white cursor-pointer"
                  >
                    Show more ({runs.length - runsLimit} remaining)
                  </button>
                </div>
              )}
            </div>

            {/* Style Changelog */}
            <div className="bg-slate-900 border border-slate-800 rounded-lg overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-100">Style Changelog</h3>
                <span className="text-xs font-mono tabular-nums text-slate-400">{changelog.length}</span>
              </div>
              <div className="divide-y divide-slate-800 max-h-[260px] overflow-y-auto">
                {changelog.length === 0 ? (
                  <p className="p-5 text-xs text-slate-400">No style mutations recorded yet.</p>
                ) : (
                  visibleChangelog.map((diff) => (
                    <div key={diff.id} className="px-5 py-3 text-xs space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-medium text-slate-100">{diff.field}</span>
                        <span className="font-mono tabular-nums text-slate-300">
                          {diff.oldValue} → {diff.newValue}
                        </span>
                      </div>
                      <p className="text-slate-400 line-clamp-2">{diff.reason}</p>
                      <p className="text-slate-500 font-mono">{formatShortDate(diff.createdAt)}</p>
                    </div>
                  ))
                )}
              </div>
              {changelog.length > changelogLimit && (
                <div className="px-5 py-2.5 border-t border-slate-800 bg-slate-950/50">
                  <button
                    type="button"
                    onClick={() => setChangelogLimit((n) => n + 10)}
                    className="text-xs text-slate-300 hover:text-white cursor-pointer"
                  >
                    Show more ({changelog.length - changelogLimit} remaining)
                  </button>
                </div>
              )}
            </div>

            {/* Active Canvas ctx Hook */}
            <div className="bg-slate-900 border border-slate-800 rounded-lg overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-100">Active Canvas ctx Hook</h3>
                <span className="text-xs font-mono text-slate-400">
                  {brain.currentCtxHook?.code ? brain.currentCtxHook.layer : 'default'}
                </span>
              </div>
              <div className="p-4">
                {brain.currentCtxHook?.code ? (
                  <pre className="p-3 bg-slate-950 border border-slate-800 text-slate-200 rounded-md text-xs font-mono overflow-x-auto max-h-[220px] whitespace-pre-wrap leading-relaxed">
                    {brain.currentCtxHook.code}
                  </pre>
                ) : (
                  <p className="text-xs text-slate-400">
                    Using default motif renderer (no custom ctx hook active).
                  </p>
                )}
              </div>
            </div>
          </aside>

          {/* Right Column: Active Run Inspector + Memory & Mailbox */}
          <div className="lg:col-span-8 space-y-6">
            {activeRun ? (
              <div className="bg-slate-900 border border-slate-800 rounded-lg overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-800 flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h2 className="text-base font-semibold text-slate-100">
                      {parsedScript?.title || `Run #${activeRun.id} (${activeRun.runKind})`}
                    </h2>
                    <p className="text-xs text-slate-400 mt-0.5 font-mono tabular-nums">
                      {activeRun.model} · {activeRun.keyLabel} · In {activeRun.promptTokens} / Out {activeRun.outputTokens} tokens · {activeRun.latencyMs}ms
                    </p>
                  </div>
                  <div className="flex items-center gap-1 p-1 bg-slate-950 border border-slate-800 rounded-md">
                    {(
                      [
                        { id: 'script', label: 'Script & Media' },
                        { id: 'prompt', label: 'Full Prompt' },
                        { id: 'raw', label: 'Raw Response' },
                        { id: 'selfModel', label: 'Self-Model' },
                      ] as const
                    ).map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setInspectorTab(t.id)}
                        className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                          inspectorTab === t.id
                            ? 'bg-slate-800 text-slate-100'
                            : 'text-slate-400 hover:text-slate-100'
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="p-6 space-y-5">
                  {/* Private Inner Monologue */}
                  {activeRun.innerMonologue && (
                    <div className="p-4 bg-slate-950/70 border border-slate-800 rounded-md">
                      <p className="text-xs font-medium text-slate-400 mb-1.5">
                        Private Inner Monologue (not spoken in video)
                      </p>
                      <p className="text-sm text-slate-200 leading-relaxed">{activeRun.innerMonologue}</p>
                    </div>
                  )}

                  {activeRun.errorMessage && (
                    <div className="p-4 bg-red-950/60 border border-red-800/70 rounded-md text-xs text-red-300 font-mono">
                      Error: {activeRun.errorMessage}
                    </div>
                  )}

                  {inspectorTab === 'script' && (
                    <div className="space-y-4">
                      {linkedVideo?.filePath && (
                        <div className="border border-slate-800 rounded-md overflow-hidden bg-black">
                          <video
                            key={linkedVideo.id}
                            controls
                            preload="metadata"
                            className="w-full max-h-[340px]"
                            src={`/api/videos/${linkedVideo.id}/stream`}
                          />
                        </div>
                      )}

                      {parsedScript?.scenes ? (
                        <div className="divide-y divide-slate-800 border border-slate-800 rounded-md">
                          {parsedScript.scenes.map((scene, i) => (
                            <div key={i} className="p-4 space-y-1.5">
                              <div className="flex items-center justify-between text-xs text-slate-400 font-mono tabular-nums">
                                <span>
                                  Scene {i + 1} · {scene.durationSec}s · {scene.mood}
                                </span>
                                <span>Cue: {scene.visualCue}</span>
                              </div>
                              <p className="text-xs font-mono text-slate-300 bg-slate-950 px-2.5 py-1.5 rounded border border-slate-800">
                                On-Screen: {scene.onScreenText}
                              </p>
                              <p className="text-sm text-slate-200 leading-relaxed">{scene.narration}</p>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-sm text-slate-400">No structured scenes parsed for this run.</p>
                      )}

                      {parsedScript?.ctxHook?.code && (
                        <div className="border border-slate-800 rounded-md overflow-hidden">
                          <div className="px-4 py-2.5 bg-slate-950 border-b border-slate-800 flex items-center justify-between text-xs">
                            <span className="font-medium text-slate-100">
                              Proposed Canvas ctx Hook ({parsedScript.ctxHook.layer})
                            </span>
                            <span className="text-slate-400">{parsedScript.ctxHook.reason}</span>
                          </div>
                          <pre className="p-3.5 bg-slate-950 text-slate-200 text-xs font-mono overflow-x-auto max-h-[200px] whitespace-pre-wrap leading-relaxed">
                            {parsedScript.ctxHook.code}
                          </pre>
                        </div>
                      )}
                    </div>
                  )}

                  {inspectorTab === 'prompt' && (
                    <pre className="p-4 bg-slate-950 border border-slate-800 text-slate-200 rounded-md text-xs font-mono overflow-x-auto max-h-[440px] whitespace-pre-wrap leading-relaxed">
                      {activeRun.promptText}
                    </pre>
                  )}

                  {inspectorTab === 'raw' && (
                    <pre className="p-4 bg-slate-950 border border-slate-800 text-slate-200 rounded-md text-xs font-mono overflow-x-auto max-h-[440px] whitespace-pre-wrap leading-relaxed">
                      {activeRun.rawResponse || '(Empty raw response)'}
                    </pre>
                  )}

                  {inspectorTab === 'selfModel' && (
                    <pre className="p-4 bg-slate-950 border border-slate-800 text-slate-200 rounded-md text-xs font-mono overflow-x-auto max-h-[440px] whitespace-pre-wrap leading-relaxed">
                      {JSON.stringify(brain.selfModel, null, 2)}
                    </pre>
                  )}
                </div>
              </div>
            ) : (
              <div className="bg-slate-900 border border-slate-800 rounded-lg p-6 space-y-3">
                <h2 className="text-base font-semibold text-slate-100">
                  {brain.config.name}&apos;s Brain Observatory
                </h2>
                <p className="text-sm text-slate-400 leading-relaxed">
                  Clean slate — no brain runs recorded yet for {brain.config.name}. Click <strong className="text-slate-200">Run Video</strong> or <strong className="text-slate-200">Generate Episode</strong> to inspect prompts, inner monologue, scripts, and rendered MP4 output.
                </p>
              </div>
            )}

            {/* Memory & Sibling Mailbox */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="bg-slate-900 border border-slate-800 rounded-lg overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-100">SQLite Memory</h3>
                  <span className="text-xs font-mono tabular-nums text-slate-400">{memories.length} entries</span>
                </div>
                <div className="divide-y divide-slate-800 max-h-[280px] overflow-y-auto">
                  {memories.length === 0 ? (
                    <p className="p-5 text-xs text-slate-400">No stored memories yet.</p>
                  ) : (
                    visibleMemories.map((mem) => (
                      <div key={mem.id} className="px-5 py-3.5 space-y-1">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-medium text-slate-100 truncate">{mem.topic}</span>
                          <span className="text-slate-500 font-mono shrink-0">{mem.kind}</span>
                        </div>
                        <p className="text-xs text-slate-400 leading-relaxed line-clamp-3">{mem.summary}</p>
                      </div>
                    ))
                  )}
                </div>
                {memories.length > memoriesLimit && (
                  <div className="px-5 py-2.5 border-t border-slate-800 bg-slate-950/50">
                    <button
                      type="button"
                      onClick={() => setMemoriesLimit((n) => n + 10)}
                      className="text-xs text-slate-300 hover:text-white cursor-pointer"
                    >
                      Show more ({memories.length - memoriesLimit} remaining)
                    </button>
                  </div>
                )}
              </div>

              <div className="bg-slate-900 border border-slate-800 rounded-lg overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-100">Sibling Mailbox</h3>
                  <span className="text-xs font-mono tabular-nums text-slate-400">{mailbox.length} letters</span>
                </div>
                <div className="divide-y divide-slate-800 max-h-[280px] overflow-y-auto">
                  {mailbox.length === 0 ? (
                    <p className="p-5 text-xs text-slate-400">No mailbox messages yet.</p>
                  ) : (
                    visibleMailbox.map((msg) => (
                      <div key={msg.id} className="px-5 py-3.5 space-y-1">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-medium text-slate-100 truncate">{msg.subject}</span>
                          <span className="font-mono text-slate-400 shrink-0">
                            {msg.fromPersonaId} → {msg.toPersonaId}
                          </span>
                        </div>
                        <p className="text-xs text-slate-400 leading-relaxed line-clamp-3">{msg.body}</p>
                        <p className="text-xs font-mono text-slate-500">
                          {msg.isRead ? 'Read' : 'Unread'} · {formatShortDate(msg.createdAt)}
                        </p>
                      </div>
                    ))
                  )}
                </div>
                {mailbox.length > mailboxLimit && (
                  <div className="px-5 py-2.5 border-t border-slate-800 bg-slate-950/50">
                    <button
                      type="button"
                      onClick={() => setMailboxLimit((n) => n + 10)}
                      className="text-xs text-slate-300 hover:text-white cursor-pointer"
                    >
                      Show more ({mailbox.length - mailboxLimit} remaining)
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
