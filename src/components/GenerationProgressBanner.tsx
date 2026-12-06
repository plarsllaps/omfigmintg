import type { JobStage, PersonaId, TrackedJob, TrackedJobVideoSummary } from '../types/dashboard';

interface GenerationProgressBannerProps {
  job: TrackedJob;
  video: TrackedJobVideoSummary | null;
  onOpenOps: () => void;
  onOpenBrain: (personaId: PersonaId) => void;
  onDismiss: () => void;
}

const PERSONA_NAMES: Record<string, string> = {
  charlotte: 'Charlotte',
  james: 'James',
  milo: 'Milo',
};

const PIPELINE_STEPS: Array<{ key: JobStage; label: string }> = [
  { key: 'queued', label: 'Queued' },
  { key: 'self_model', label: 'Self-Model' },
  { key: 'scripting', label: 'Script' },
  { key: 'evolving', label: 'Style' },
  { key: 'tts', label: 'Voiceover' },
  { key: 'rendering', label: 'Render MP4' },
  { key: 'finalizing', label: 'Finalize' },
];

const STAGE_ORDER: Record<JobStage, number> = {
  queued: 0,
  self_model: 1,
  scripting: 2,
  evolving: 3,
  tts: 4,
  rendering: 5,
  finalizing: 6,
  completed: 7,
  failed: 7,
};

export function GenerationProgressBanner({
  job,
  video,
  onOpenOps,
  onOpenBrain,
  onDismiss,
}: GenerationProgressBannerProps) {
  const personaName = PERSONA_NAMES[job.personaId] || job.personaId;
  const stage: JobStage = (job.stage as JobStage) || (job.status === 'completed' ? 'completed' : 'queued');
  const pct = typeof job.progressPct === 'number' ? job.progressPct : job.status === 'completed' ? 100 : 0;
  const isCompleted = job.status === 'completed' || stage === 'completed';
  const isFailed = job.status === 'dead_letter' || job.status === 'failed' || stage === 'failed';
  const isRetrying = !isCompleted && !isFailed && job.status === 'pending' && Boolean(job.lastError);
  const currentStepIdx = STAGE_ORDER[stage] ?? 0;

  const jobLabel = job.jobType === 'check_reactions' ? 'Sibling Reaction Video' : 'New Episode';
  const barColor = isFailed
    ? 'bg-red-500'
    : isCompleted
    ? 'bg-emerald-500'
    : isRetrying
    ? 'bg-amber-400'
    : 'bg-sky-400';

  return (
    <section
      aria-label="Episode generation progress"
      data-testid="generation-progress-banner"
      className="bg-slate-900 border border-slate-800 rounded-lg p-5 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold text-slate-100">
              {personaName} · {jobLabel}
            </h2>
            <span
              className={`text-[11px] font-mono px-2 py-0.5 rounded border ${
                isFailed
                  ? 'bg-red-950/60 border-red-800/70 text-red-300'
                  : isCompleted
                  ? 'bg-emerald-950/60 border-emerald-800/70 text-emerald-300'
                  : isRetrying
                  ? 'bg-amber-950/60 border-amber-800/70 text-amber-300'
                  : 'bg-slate-800 border-slate-700 text-slate-200'
              }`}
            >
              {isFailed ? 'Failed' : isCompleted ? 'Completed' : isRetrying ? 'Retrying' : job.status === 'running' ? 'Running' : 'Queued'}
            </span>
          </div>
          <p className="text-xs text-slate-400" role="status">
            {job.stageDetail || (isCompleted ? 'Episode generation completed.' : 'Waiting for worker...')}
          </p>
        </div>

        <div className="flex items-center gap-3">
          <span className="text-sm font-mono font-semibold tabular-nums text-slate-100">{pct}%</span>
          {(isCompleted || isFailed) && (
            <button
              type="button"
              onClick={onDismiss}
              className="text-xs text-slate-400 hover:text-slate-100 cursor-pointer"
            >
              Dismiss
            </button>
          )}
        </div>
      </div>

      {/* Progress Bar */}
      <div className="w-full h-2 bg-slate-800 rounded-full overflow-hidden">
        <div
          className={`h-full transition-all duration-300 ${barColor}`}
          style={{ width: `${Math.max(4, pct)}%` }}
        />
      </div>

      {/* Pipeline Stage Stepper */}
      <div className="grid grid-cols-4 sm:grid-cols-7 gap-2">
        {PIPELINE_STEPS.map((step, idx) => {
          const done = isCompleted || (!isFailed && currentStepIdx > idx);
          const active = !isCompleted && !isFailed && currentStepIdx === idx;
          return (
            <div
              key={step.key}
              className={`px-2 py-1.5 rounded border text-[11px] font-mono text-center truncate ${
                done
                  ? 'bg-emerald-950/60 border-emerald-800/70 text-emerald-300'
                  : active
                  ? 'bg-slate-100 border-slate-100 text-slate-950 font-semibold'
                  : 'bg-slate-950 border-slate-800 text-slate-500'
              }`}
            >
              {done ? `✓ ${step.label}` : step.label}
            </div>
          );
        })}
      </div>

      {/* Completion or Error Actions */}
      {isFailed && job.lastError && (
        <p className="text-xs font-mono text-red-300 bg-red-950/60 border border-red-800/70 rounded px-3 py-2">
          {job.lastError}
        </p>
      )}

      {isCompleted && (
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800">
          <div className="text-xs text-slate-400 font-mono">
            {video
              ? `${video.title} · ${video.durationSec.toFixed(1)}s · TTS: ${video.ttsProvider} · ${video.status}`
              : `Job ${job.id} finished.`}
          </div>
          <div className="flex items-center gap-2">
            {video && (
              <button
                type="button"
                onClick={onOpenOps}
                className="px-3 py-1.5 text-xs font-medium bg-slate-100 text-slate-950 rounded-md hover:bg-white cursor-pointer"
              >
                Play &amp; Review in Ops
              </button>
            )}
            {(job.personaId === 'charlotte' || job.personaId === 'james' || job.personaId === 'milo') && (
              <button
                type="button"
                onClick={() => onOpenBrain(job.personaId as PersonaId)}
                className="px-3 py-1.5 text-xs font-medium bg-slate-800 border border-slate-700 text-slate-200 rounded-md hover:bg-slate-700 cursor-pointer"
              >
                Inspect Brain Run
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
