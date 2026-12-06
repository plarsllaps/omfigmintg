import { useEffect, useState } from 'react';
import type { OpsResponse, PersonaId } from '../types/dashboard';
import { YouTubeOAuthChannels } from './YouTubeOAuthChannels';

interface OpsViewProps {
  ops: OpsResponse | null;
  loading: boolean;
  onVideoDecision: (videoId: string, decision: 'approved' | 'rejected', reviewer: string, note: string) => Promise<void>;
  onCommentDecision: (commentId: string, action: 'send' | 'reject' | 'redraft', replyText?: string) => Promise<void>;
  onTriggerJob: (personaId: PersonaId, jobType: 'generate_video' | 'check_reactions' | 'fetch_comments' | 'sync_analytics') => Promise<void>;
  onRefreshData: () => Promise<void>;
}

const PERSONA_NAMES: Record<string, string> = {
  charlotte: 'Charlotte',
  james: 'James',
  milo: 'Milo',
  system: 'System',
};

function shortTime(iso: string | null): string {
  if (!iso) return '—';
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

function byNewest(aIso: string | null | undefined, bIso: string | null | undefined): number {
  const aMs = aIso ? Date.parse(aIso) || 0 : 0;
  const bMs = bIso ? Date.parse(bIso) || 0 : 0;
  return bMs - aMs;
}

export function OpsView({ ops, loading, onVideoDecision, onCommentDecision, onTriggerJob, onRefreshData }: OpsViewProps) {
  const [reviewer, setReviewer] = useState(ops?.operatorName || 'Operator');
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [replyEdits, setReplyEdits] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [pendingLimit, setPendingLimit] = useState(5);
  const [commentLimit, setCommentLimit] = useState(6);
  const [jobLimit, setJobLimit] = useState(10);
  const [eventLimit, setEventLimit] = useState(10);

  useEffect(() => {
    if (ops?.operatorName) {
      setReviewer(ops.operatorName);
    }
  }, [ops?.operatorName]);

  if (loading && !ops) {
    return (
      <div className="p-8 bg-slate-900 border border-slate-800 rounded-lg text-sm text-slate-400">
        Loading operations queues, key pool, and scheduler logs...
      </div>
    );
  }

  if (!ops) {
    return (
      <div className="p-8 bg-slate-900 border border-slate-800 rounded-lg text-sm text-slate-400">
        Operations data unavailable.
      </div>
    );
  }

  const pendingVideos = ops.approvalQueue
    .filter((v) => v.status === 'pending_approval')
    .sort((a, b) => byNewest(a.createdAt, b.createdAt));
  const recentVideos = ops.approvalQueue
    .filter((v) => v.status !== 'pending_approval')
    .sort((a, b) => byNewest(a.createdAt, b.createdAt))
    .slice(0, 6);
  const recentLogs = [...ops.approvalLogs]
    .sort((a, b) => byNewest(a.createdAt, b.createdAt))
    .slice(0, 5);
  const sortedComments = [...ops.commentQueue].sort((a, b) => byNewest(a.createdAt, b.createdAt));
  const sortedJobs = [...ops.jobs].sort((a, b) =>
    byNewest(a.updatedAt || a.createdAt, b.updatedAt || b.createdAt)
  );
  const sortedEvents = [...ops.systemEvents].sort((a, b) => byNewest(a.createdAt, b.createdAt));

  const visiblePending = pendingVideos.slice(0, pendingLimit);
  const visibleComments = sortedComments.slice(0, commentLimit);
  const visibleJobs = sortedJobs.slice(0, jobLimit);
  const visibleEvents = sortedEvents.slice(0, eventLimit);

  return (
    <div className="space-y-6">
      {/* 1. Upload / Approval Queue */}
      <section className="bg-slate-900 border border-slate-800 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-800 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-100">Upload &amp; Approval Queue</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              {pendingVideos.length} awaiting review · Newest first · Reviewer attribution feeds into each mind&apos;s self-model
            </p>
          </div>
          <label className="text-xs text-slate-300 flex items-center gap-2">
            <span>Reviewer name</span>
            <input
              type="text"
              value={reviewer}
              onChange={(e) => setReviewer(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-slate-700 rounded-md bg-slate-950 text-slate-100 w-36"
            />
          </label>
        </div>

        <div className="divide-y divide-slate-800 max-h-[720px] overflow-y-auto">
          {pendingVideos.length === 0 ? (
            <p className="p-6 text-xs text-slate-400">
              No videos pending approval. Trigger a new episode below or wait for the next cron cycle.
            </p>
          ) : (
            visiblePending.map((v) => (
              <div key={v.id} className="p-6 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1 min-w-0 flex-1">
                    <h3 className="text-sm font-semibold text-slate-100">{v.title}</h3>
                    <p className="text-xs text-slate-400 font-mono tabular-nums">
                      {PERSONA_NAMES[v.personaId] || v.personaId} · {v.durationSec.toFixed(1)}s · TTS: {v.ttsProvider} · {v.filePath ? 'MP4 Ready' : 'Draft Script'} · {shortTime(v.createdAt)}
                    </p>
                    <p className="text-xs text-slate-300 line-clamp-2">{v.description}</p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={busyId === v.id}
                      aria-label={`Approve '${v.title}'`}
                      onClick={async () => {
                        setBusyId(v.id);
                        try {
                          await onVideoDecision(v.id, 'approved', reviewer || 'operator', notes[v.id] || '');
                        } finally {
                          setBusyId(null);
                        }
                      }}
                      className="px-3.5 py-1.5 text-xs font-medium bg-slate-100 text-slate-950 rounded-md hover:bg-white disabled:opacity-50 cursor-pointer whitespace-nowrap"
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      disabled={busyId === v.id}
                      aria-label={`Reject '${v.title}'`}
                      onClick={async () => {
                        setBusyId(v.id);
                        try {
                          await onVideoDecision(v.id, 'rejected', reviewer || 'operator', notes[v.id] || 'Rejected by operator');
                        } finally {
                          setBusyId(null);
                        }
                      }}
                      className="px-3.5 py-1.5 text-xs font-medium bg-red-950/60 border border-red-800/70 text-red-300 rounded-md hover:bg-red-900/60 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                    >
                      Reject
                    </button>
                  </div>
                </div>

                {v.filePath && (
                  <div className="bg-black rounded-md overflow-hidden border border-slate-800">
                    <video
                      controls
                      preload="metadata"
                      className="w-full max-h-[280px]"
                      src={`/api/videos/${v.id}/stream`}
                    />
                  </div>
                )}

                <div>
                  <input
                    type="text"
                    aria-label={`Decision note for ${v.title}`}
                    placeholder="Optional approval or rejection reason (visible to AI self-model)..."
                    value={notes[v.id] ?? ''}
                    onChange={(e) => setNotes((prev) => ({ ...prev, [v.id]: e.target.value }))}
                    className="w-full px-3 py-2 text-xs border border-slate-700 rounded-md bg-slate-950 text-slate-100 placeholder:text-slate-500"
                  />
                </div>
              </div>
            ))
          )}
        </div>

        {pendingVideos.length > 5 && (
          <div className="px-6 py-3 border-t border-slate-800 bg-slate-950/60 flex items-center justify-between text-xs">
            <span className="text-slate-400 font-mono">
              Showing {visiblePending.length} of {pendingVideos.length} pending
            </span>
            {visiblePending.length < pendingVideos.length ? (
              <button
                type="button"
                onClick={() => setPendingLimit((n) => n + 5)}
                className="text-slate-200 hover:text-white font-medium cursor-pointer"
              >
                Show more
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setPendingLimit(5)}
                className="text-slate-400 hover:text-slate-200 cursor-pointer"
              >
                Collapse
              </button>
            )}
          </div>
        )}

        {recentVideos.length > 0 && recentLogs.length > 0 && (
          <div className="px-6 py-4 bg-slate-950/70 border-t border-slate-800">
            <h3 className="text-xs font-semibold text-slate-300 mb-2">Recent Queue Decisions</h3>
            <div className="space-y-1.5 text-xs">
              {recentLogs.map((log) => (
                <div key={log.id} className="flex flex-wrap items-center justify-between gap-2 text-slate-400">
                  <span className="truncate">
                    <span className="font-medium text-slate-200">{log.videoTitle || log.videoId}</span> — {log.decision} by{' '}
                    <span className="font-mono text-slate-300">{log.reviewer}</span>
                    {log.note ? ` (${log.note})` : ''}
                  </span>
                  <span className="font-mono text-slate-500 shrink-0">{shortTime(log.createdAt)}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* 2. Comment-Reply Queue */}
      <section className="bg-slate-900 border border-slate-800 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-100">Comment-Reply Queue</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Newest first · Spam/abuse filtered before Gemini drafts replies within daily caps
            </p>
          </div>
          <span className="text-xs font-mono text-slate-400 tabular-nums">
            Showing {visibleComments.length} of {sortedComments.length}
          </span>
        </div>

        <div className="divide-y divide-slate-800 max-h-[520px] overflow-y-auto">
          {sortedComments.length === 0 ? (
            <p className="p-6 text-xs text-slate-400">No comments ingested yet.</p>
          ) : (
            visibleComments.map((c) => {
              const replyValue = replyEdits[c.id] ?? c.proposedReply ?? '';
              return (
                <div key={c.id} className="p-5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="text-slate-100 font-medium">
                      {c.author}{' '}
                      <span className="text-slate-400 font-normal">
                        on {PERSONA_NAMES[c.personaId] || c.personaId} · {c.videoTitle || c.videoId}
                      </span>
                    </div>
                    <div className="font-mono text-slate-400">
                      {c.isSpam ? `SPAM FILTERED (${c.spamReason})` : `${c.sentiment} · ${c.replyStatus}`} · {shortTime(c.createdAt)}
                    </div>
                  </div>
                  <p className="text-sm text-slate-200 line-clamp-3">{c.text}</p>

                  {!c.isSpam && c.replyStatus === 'pending_approval' && (
                    <div className="pt-2 space-y-2">
                      <textarea
                        rows={2}
                        aria-label={`Draft reply to ${c.author}`}
                        value={replyValue}
                        onChange={(e) => setReplyEdits((prev) => ({ ...prev, [c.id]: e.target.value }))}
                        className="w-full px-3 py-2 text-xs border border-slate-700 rounded-md bg-slate-950 text-slate-100"
                      />
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={busyId === c.id}
                          aria-label={`Send reply to ${c.author}`}
                          onClick={async () => {
                            setBusyId(c.id);
                            try {
                              await onCommentDecision(c.id, 'send', replyValue);
                            } finally {
                              setBusyId(null);
                            }
                          }}
                          className="px-3 py-1.5 text-xs font-medium bg-slate-100 text-slate-950 rounded-md hover:bg-white cursor-pointer"
                        >
                          Send Reply
                        </button>
                        <button
                          type="button"
                          disabled={busyId === c.id}
                          aria-label={`Redraft reply to ${c.author}`}
                          onClick={async () => {
                            setBusyId(c.id);
                            try {
                              await onCommentDecision(c.id, 'redraft');
                            } finally {
                              setBusyId(null);
                            }
                          }}
                          className="px-3 py-1.5 text-xs font-medium bg-slate-800 border border-slate-700 text-slate-200 rounded-md hover:bg-slate-700 cursor-pointer"
                        >
                          Redraft
                        </button>
                        <button
                          type="button"
                          disabled={busyId === c.id}
                          aria-label={`Dismiss comment from ${c.author}`}
                          onClick={async () => {
                            setBusyId(c.id);
                            try {
                              await onCommentDecision(c.id, 'reject');
                            } finally {
                              setBusyId(null);
                            }
                          }}
                          className="px-3 py-1.5 text-xs font-medium bg-slate-950 border border-slate-700 text-slate-400 rounded-md hover:text-slate-200 hover:bg-slate-800 cursor-pointer"
                        >
                          Dismiss
                        </button>
                      </div>
                    </div>
                  )}

                  {c.replyStatus === 'sent' && c.proposedReply && (
                    <p className="text-xs text-slate-300 bg-slate-950 px-3 py-2 rounded border border-slate-800 line-clamp-2">
                      Replied: {c.proposedReply}
                    </p>
                  )}
                </div>
              );
            })
          )}
        </div>

        {sortedComments.length > 6 && (
          <div className="px-6 py-3 border-t border-slate-800 bg-slate-950/60 flex items-center justify-between text-xs">
            <span className="text-slate-400 font-mono">
              {visibleComments.length} / {sortedComments.length} shown
            </span>
            {visibleComments.length < sortedComments.length ? (
              <button
                type="button"
                onClick={() => setCommentLimit((n) => n + 6)}
                className="text-slate-200 hover:text-white font-medium cursor-pointer"
              >
                Show more
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setCommentLimit(6)}
                className="text-slate-400 hover:text-slate-200 cursor-pointer"
              >
                Collapse
              </button>
            )}
          </div>
        )}
      </section>

      {/* 3. Gemini Key Pool & Cron Schedules */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-slate-900 border border-slate-800 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-800">
            <h2 className="text-base font-semibold text-slate-100">Gemini API Key Pool</h2>
            <p className="text-xs text-slate-400 mt-0.5">Automatic 429 rotation with exponential backoff</p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-800 bg-slate-950 text-slate-400">
                  <th className="py-2.5 px-4">Key</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3 text-right">Requests</th>
                  <th className="py-2.5 px-3 text-right">Tokens</th>
                  <th className="py-2.5 px-4 text-right">Errors</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {ops.keys.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-5 px-4 text-slate-400">
                      No keys found in GEMINI_KEYS or GEMINI_API_KEY.
                    </td>
                  </tr>
                ) : (
                  ops.keys.map((k) => (
                    <tr key={k.keyHash}>
                      <td className="py-2.5 px-4 font-mono text-slate-100">{k.keyLabel}</td>
                      <td className="py-2.5 px-3 font-mono text-slate-300">{k.status}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-200">{k.requestsCount}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-200">{k.tokensUsed.toLocaleString()}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-300">{k.errorCount}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="bg-slate-900 border border-slate-800 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-slate-100">Schedules &amp; Manual Triggers</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Scheduler: {ops.schedulerEnabled ? 'Enabled (node-cron)' : 'Disabled'}
              </p>
            </div>
          </div>
          <div className="divide-y divide-slate-800">
            {ops.schedules.map((s) => (
              <div key={s.personaId} className="p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="text-sm font-semibold text-slate-100">{s.name}</span>
                    <span className="text-xs text-slate-400 ml-2 font-mono">
                      Video: {s.schedule.videoCron} · React: {s.schedule.reactionCron}
                    </span>
                  </div>
                  <span className="text-xs font-mono text-slate-400">
                    {s.youtube.channelTitle ? `${s.youtube.channelTitle} · ` : ''}
                    {s.youtube.refreshTokenConfigured ? 'OAuth2 Ready' : 'Not Connected'}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {(
                    [
                      { job: 'generate_video', label: 'Generate Video' },
                      { job: 'check_reactions', label: 'Check Reactions' },
                      { job: 'fetch_comments', label: 'Fetch Comments' },
                      { job: 'sync_analytics', label: 'Sync Analytics' },
                    ] as const
                  ).map((btn) => (
                    <button
                      key={btn.job}
                      type="button"
                      aria-label={`${btn.label} for ${s.name}`}
                      onClick={() => onTriggerJob(s.personaId, btn.job)}
                      className="px-2.5 py-1 text-xs font-medium bg-slate-800 border border-slate-700 text-slate-200 rounded hover:bg-slate-700 cursor-pointer whitespace-nowrap"
                    >
                      {btn.label}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* 3b. Per-Channel YouTube OAuth2 Buttons */}
      <section className="space-y-3" aria-label="YouTube OAuth2 Channel Controls">
        <div>
          <h2 className="text-base font-semibold text-slate-100">YouTube OAuth2 Channel Tokens</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Authorize, refresh, or disconnect each personality&apos;s YouTube refresh token individually without editing .env.
          </p>
        </div>
        <YouTubeOAuthChannels
          compact
          channels={ops.schedules.map((s) => ({
            personaId: s.personaId,
            name: s.name,
            trope: s.trope,
            youtube: s.youtube,
          }))}
          onRefreshData={onRefreshData}
        />
      </section>

      {/* 4. Persistent Jobs & System Events */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-slate-900 border border-slate-800 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-100">Persistent Job Queue</h2>
            <span className="text-xs font-mono tabular-nums text-slate-400">
              {ops.locks.length} active locks · Newest first
            </span>
          </div>
          <div className="divide-y divide-slate-800 max-h-[340px] overflow-y-auto text-xs">
            {sortedJobs.length === 0 ? (
              <p className="p-5 text-slate-400">Queue is empty.</p>
            ) : (
              visibleJobs.map((j) => {
                const pct =
                  j.status === 'completed' ? 100 : typeof j.progressPct === 'number' ? j.progressPct : 0;
                const displayStage = j.status === 'completed' ? 'completed' : j.stage;
                return (
                  <div key={j.id} className="px-5 py-3 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-medium text-slate-100">
                        {PERSONA_NAMES[j.personaId] || j.personaId} · {j.jobType}
                      </span>
                      <span className="font-mono text-slate-300 tabular-nums">
                        {displayStage && displayStage !== j.status ? `${displayStage} · ` : ''}{j.status} ({pct}%)
                      </span>
                    </div>
                    {j.stageDetail && <p className="text-slate-300 line-clamp-2">{j.stageDetail}</p>}
                    {(j.status === 'running' || j.status === 'pending') && (
                      <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-slate-100 transition-all duration-300"
                          style={{ width: `${Math.max(4, pct)}%` }}
                        />
                      </div>
                    )}
                    {j.lastError && <p className="text-red-400 font-mono line-clamp-2">{j.lastError}</p>}
                    <p className="text-slate-500 font-mono">
                      Attempt {j.attempts}/{j.maxAttempts} · {shortTime(j.updatedAt)}
                    </p>
                  </div>
                );
              })
            )}
          </div>
          {sortedJobs.length > 10 && (
            <div className="px-5 py-2.5 border-t border-slate-800 bg-slate-950/60 flex items-center justify-between text-xs">
              <span className="text-slate-400 font-mono">
                {visibleJobs.length} / {sortedJobs.length} shown
              </span>
              {visibleJobs.length < sortedJobs.length ? (
                <button
                  type="button"
                  onClick={() => setJobLimit((n) => n + 10)}
                  className="text-slate-200 hover:text-white font-medium cursor-pointer"
                >
                  Show more
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setJobLimit(10)}
                  className="text-slate-400 hover:text-slate-200 cursor-pointer"
                >
                  Collapse
                </button>
              )}
            </div>
          )}
        </section>

        <section className="bg-slate-900 border border-slate-800 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-100">System Events &amp; Errors</h2>
            <span className="text-xs font-mono text-slate-400">Newest first</span>
          </div>
          <div className="divide-y divide-slate-800 max-h-[340px] overflow-y-auto text-xs">
            {sortedEvents.length === 0 ? (
              <p className="p-5 text-slate-400">No system events logged.</p>
            ) : (
              visibleEvents.map((ev) => (
                <div key={ev.id} className="px-5 py-3 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-medium text-slate-100">
                      {PERSONA_NAMES[ev.personaId] || ev.personaId} · {ev.eventType}
                    </span>
                    <span className="font-mono text-slate-400">{ev.severity}</span>
                  </div>
                  <p className="text-slate-300 line-clamp-3">{ev.message}</p>
                  <p className="text-slate-500 font-mono">{shortTime(ev.createdAt)}</p>
                </div>
              ))
            )}
          </div>
          {sortedEvents.length > 10 && (
            <div className="px-5 py-2.5 border-t border-slate-800 bg-slate-950/60 flex items-center justify-between text-xs">
              <span className="text-slate-400 font-mono">
                {visibleEvents.length} / {sortedEvents.length} shown
              </span>
              {visibleEvents.length < sortedEvents.length ? (
                <button
                  type="button"
                  onClick={() => setEventLimit((n) => n + 10)}
                  className="text-slate-200 hover:text-white font-medium cursor-pointer"
                >
                  Show more
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setEventLimit(10)}
                  className="text-slate-400 hover:text-slate-200 cursor-pointer"
                >
                  Collapse
                </button>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
