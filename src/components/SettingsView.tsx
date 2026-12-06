import { useEffect, useState } from 'react';
import type { AppSettings, PersonaId, PersonaOverview } from '../types/dashboard';
import { YouTubeOAuthChannels } from './YouTubeOAuthChannels';

interface SettingsViewProps {
  settings: AppSettings | null;
  personas: PersonaOverview[];
  loading: boolean;
  onSaveSettings: (next: AppSettings) => Promise<{ ok: boolean; error?: string }>;
  onRefreshOAuth: () => Promise<void>;
}

const PERSONA_LABELS: Record<PersonaId, { name: string; trope: string }> = {
  charlotte: { name: 'Charlotte', trope: 'Shy Older Sister' },
  james: { name: 'James', trope: 'Calm Younger Brother' },
  milo: { name: 'Milo', trope: 'Night-Owl Tinkerer' },
};

export function SettingsView({ settings, personas, loading, onSaveSettings, onRefreshOAuth }: SettingsViewProps) {
  const [draft, setDraft] = useState<AppSettings | null>(settings);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  if (loading && !draft) {
    return (
      <div className="p-8 bg-slate-900 border border-slate-800 rounded-lg text-sm text-slate-400">
        Loading studio settings from SQLite...
      </div>
    );
  }

  if (!draft) {
    return (
      <div className="p-8 bg-slate-900 border border-slate-800 rounded-lg text-sm text-slate-400">
        Settings unavailable.
      </div>
    );
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg(null);
    setSavedMsg(null);
    try {
      const res = await onSaveSettings(draft);
      if (!res.ok) {
        setErrorMsg(res.error || 'Failed to save settings.');
      } else {
        setSavedMsg('Settings saved to SQLite and active cron schedules reloaded.');
      }
    } finally {
      setSaving(false);
    }
  };

  const updateSchedule = (
    personaId: PersonaId,
    field: 'videoCron' | 'commentCron' | 'reactionCron' | 'analyticsCron',
    value: string
  ) => {
    setDraft((prev) =>
      prev
        ? {
            ...prev,
            schedules: {
              ...prev.schedules,
              [personaId]: {
                ...prev.schedules[personaId],
                [field]: value,
              },
            },
          }
        : prev
    );
  };

  return (
    <div className="space-y-6">
      <form onSubmit={handleSubmit} className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-slate-100">Studio Settings</h1>
            <p className="text-xs text-slate-400 mt-1">
              Operational toggles, guardrails, local TTS paths, and cron schedules are persisted in SQLite. API keys and OAuth client secrets remain in .env.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => {
                setDraft(settings);
                setErrorMsg(null);
                setSavedMsg(null);
              }}
              className="px-3.5 py-2 text-xs font-medium bg-slate-800 border border-slate-700 text-slate-200 rounded-md hover:bg-slate-700 cursor-pointer"
            >
              Reset
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-semibold bg-slate-100 text-slate-950 rounded-md hover:bg-white disabled:opacity-50 cursor-pointer"
            >
              {saving ? 'Saving...' : 'Save Settings'}
            </button>
          </div>
        </div>

        {errorMsg && (
          <div role="alert" className="p-4 bg-red-950/60 border border-red-800/70 rounded-md text-xs text-red-200">
            {errorMsg}
          </div>
        )}

        {savedMsg && (
          <div role="status" className="p-4 bg-emerald-950/60 border border-emerald-800/70 rounded-md text-xs text-emerald-200">
            {savedMsg}
          </div>
        )}

        {/* Per-Channel YouTube OAuth2 Connections */}
        <section className="space-y-3" aria-label="YouTube Channel OAuth2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">YouTube Channel OAuth2 Connections</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Connect or refresh each personality&apos;s YouTube refresh token individually via OAuth2 (saved to SQLite; overrides .env fallback).
              </p>
            </div>
          </div>
          <YouTubeOAuthChannels
            channels={personas.map((p) => ({
              personaId: p.id,
              name: p.name,
              trope: p.trope,
              youtube: p.youtubeConfigured,
            }))}
            onRefreshData={onRefreshOAuth}
          />
        </section>

        {/* Automation & Pipeline Toggles */}
        <section className="bg-slate-900 border border-slate-800 rounded-lg overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-800">
            <h2 className="text-sm font-semibold text-slate-100">Operator Identity &amp; Automation</h2>
          </div>
          <div className="px-6 py-4 border-b border-slate-800 grid grid-cols-1 md:grid-cols-2 gap-4 items-center">
            <div>
              <label htmlFor="setting-operatorName" className="text-sm font-medium text-slate-100 block">
                Operator Name
              </label>
              <span className="text-xs text-slate-400 mt-0.5 block">
                Used as the reviewer attribution and your name when chatting directly with Charlotte, James, and Milo.
              </span>
            </div>
            <input
              id="setting-operatorName"
              type="text"
              maxLength={50}
              value={draft.operatorName}
              onChange={(e) => setDraft({ ...draft, operatorName: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-700 rounded-md bg-slate-950 text-slate-100"
            />
          </div>
          <div className="divide-y divide-slate-800">
            {(
              [
                {
                  key: 'enableScheduler',
                  label: 'Enable Autonomous Cron Scheduler',
                  desc: 'Run each persona’s video, comment, reaction, and analytics cron jobs automatically.',
                },
                {
                  key: 'autoApproveUploads',
                  label: 'Auto-Approve Rendered Videos',
                  desc: 'Skip the manual Ops approval queue and enqueue YouTube uploads immediately after rendering.',
                },
                {
                  key: 'autoReplyComments',
                  label: 'Auto-Send Drafted Comment Replies',
                  desc: 'Publish non-spam character replies directly to YouTube instead of holding them in Ops.',
                },
                {
                  key: 'allowCustomCtx',
                  label: 'Allow Custom Canvas ctx Hooks',
                  desc: 'Permit personalities to write sandboxed Canvas 2D JavaScript (background or overlay layers) during video rendering.',
                },
              ] as const
            ).map((item) => (
              <label
                key={item.key}
                htmlFor={`setting-${item.key}`}
                className="px-6 py-4 flex items-start justify-between gap-6 cursor-pointer hover:bg-slate-800/40"
              >
                <div>
                  <span className="text-sm font-medium text-slate-100 block">{item.label}</span>
                  <span className="text-xs text-slate-400 mt-0.5 block">{item.desc}</span>
                </div>
                <input
                  id={`setting-${item.key}`}
                  type="checkbox"
                  checked={draft[item.key]}
                  onChange={(e) => setDraft({ ...draft, [item.key]: e.target.checked })}
                  className="mt-1 h-4 w-4 accent-slate-200 rounded border-slate-600 cursor-pointer shrink-0"
                />
              </label>
            ))}
          </div>
        </section>

        {/* Guardrails, Piper TTS, and OAuth Redirect */}
        <section className="bg-slate-900 border border-slate-800 rounded-lg overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-800">
            <h2 className="text-sm font-semibold text-slate-100">Guardrails, Local TTS &amp; OAuth Redirect</h2>
          </div>
          <div className="p-6 grid grid-cols-1 md:grid-cols-3 gap-5">
            <div>
              <label htmlFor="setting-commentDailyReplyCap" className="block text-xs font-medium text-slate-300 mb-1.5">
                Comment Daily Reply Cap
              </label>
              <input
                id="setting-commentDailyReplyCap"
                type="number"
                min={0}
                max={200}
                value={draft.commentDailyReplyCap}
                onChange={(e) => setDraft({ ...draft, commentDailyReplyCap: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-700 rounded-md bg-slate-950 text-slate-100"
              />
              <p className="mt-1 text-xs text-slate-400">Max replies per channel per day (0–200).</p>
            </div>

            <div>
              <label htmlFor="setting-reactionCooldownHours" className="block text-xs font-medium text-slate-300 mb-1.5">
                Reaction Cooldown (Hours)
              </label>
              <input
                id="setting-reactionCooldownHours"
                type="number"
                min={0.5}
                max={168}
                step={0.5}
                value={draft.reactionCooldownHours}
                onChange={(e) => setDraft({ ...draft, reactionCooldownHours: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-700 rounded-md bg-slate-950 text-slate-100"
              />
              <p className="mt-1 text-xs text-slate-400">Minimum wait between sibling reaction videos.</p>
            </div>

            <div>
              <label htmlFor="setting-reactionMaxChainDepth" className="block text-xs font-medium text-slate-300 mb-1.5">
                Max Reaction Chain Depth
              </label>
              <input
                id="setting-reactionMaxChainDepth"
                type="number"
                min={1}
                max={10}
                value={draft.reactionMaxChainDepth}
                onChange={(e) => setDraft({ ...draft, reactionMaxChainDepth: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-700 rounded-md bg-slate-950 text-slate-100"
              />
              <p className="mt-1 text-xs text-slate-400">Prevents infinite sibling reply loops (1–10).</p>
            </div>

            <div>
              <label htmlFor="setting-piperBin" className="block text-xs font-medium text-slate-300 mb-1.5">
                Piper Binary Path
              </label>
              <input
                id="setting-piperBin"
                type="text"
                value={draft.piperBin}
                onChange={(e) => setDraft({ ...draft, piperBin: e.target.value })}
                className="w-full px-3 py-2 text-xs font-mono border border-slate-700 rounded-md bg-slate-950 text-slate-100"
              />
              <p className="mt-1 text-xs text-slate-400">Local fallback TTS executable name or path.</p>
            </div>

            <div>
              <label htmlFor="setting-piperModel" className="block text-xs font-medium text-slate-300 mb-1.5">
                Piper ONNX Model Path
              </label>
              <input
                id="setting-piperModel"
                type="text"
                value={draft.piperModel}
                onChange={(e) => setDraft({ ...draft, piperModel: e.target.value })}
                className="w-full px-3 py-2 text-xs font-mono border border-slate-700 rounded-md bg-slate-950 text-slate-100"
              />
              <p className="mt-1 text-xs text-slate-400">Default local voice model when Gemini TTS skips.</p>
            </div>

            <div>
              <label htmlFor="setting-youtubeRedirectUri" className="block text-xs font-medium text-slate-300 mb-1.5">
                YouTube OAuth Redirect URI
              </label>
              <input
                id="setting-youtubeRedirectUri"
                type="url"
                value={draft.youtubeRedirectUri}
                onChange={(e) => setDraft({ ...draft, youtubeRedirectUri: e.target.value })}
                className="w-full px-3 py-2 text-xs font-mono border border-slate-700 rounded-md bg-slate-950 text-slate-100"
              />
              <p className="mt-1 text-xs text-slate-400">Must match Google Cloud OAuth authorized redirect URI.</p>
            </div>
          </div>
        </section>

        {/* Persona Cron Schedules */}
        <section className="bg-slate-900 border border-slate-800 rounded-lg overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-100">Persona Cron Schedules</h2>
            <span className="text-xs text-slate-400">Standard 5-field cron expressions (validated on save)</span>
          </div>
          <div className="divide-y divide-slate-800">
            {(['charlotte', 'james', 'milo'] as PersonaId[]).map((pid) => {
              const meta = PERSONA_LABELS[pid];
              const sched = draft.schedules[pid];
              return (
                <div key={pid} className="p-6 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold text-slate-100">{meta.name}</span>
                    <span className="text-xs text-slate-400">{meta.trope}</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    {(
                      [
                        { key: 'videoCron', label: 'Video Cron' },
                        { key: 'commentCron', label: 'Comments Cron' },
                        { key: 'reactionCron', label: 'Reaction Cron' },
                        { key: 'analyticsCron', label: 'Analytics Cron' },
                      ] as const
                    ).map((f) => (
                      <div key={f.key}>
                        <label
                          htmlFor={`cron-${pid}-${f.key}`}
                          className="block text-xs text-slate-400 mb-1"
                        >
                          {f.label}
                        </label>
                        <input
                          id={`cron-${pid}-${f.key}`}
                          type="text"
                          value={sched[f.key]}
                          onChange={(e) => updateSchedule(pid, f.key, e.target.value)}
                          className="w-full px-3 py-1.5 text-xs font-mono tabular-nums border border-slate-700 rounded-md bg-slate-950 text-slate-100"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </form>
    </div>
  );
}
