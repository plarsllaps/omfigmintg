import { useCallback, useEffect, useState } from 'react';
import { AnalyticsView } from './components/AnalyticsView';
import { BrainView } from './components/BrainView';
import { GenerationProgressBanner } from './components/GenerationProgressBanner';
import { InteractionsView } from './components/InteractionsView';
import { OpsView } from './components/OpsView';
import { SettingsView } from './components/SettingsView';
import { TopBar } from './components/TopBar';
import type {
  ActiveTab,
  AnalyticsResponse,
  AppSettings,
  BrainResponse,
  InteractionsResponse,
  OpsResponse,
  OverviewResponse,
  PersonaId,
  TrackedJob,
  TrackedJobVideoSummary,
} from './types/dashboard';

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('brain');
  const [selectedPersona, setSelectedPersona] = useState<PersonaId>('charlotte');
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [brain, setBrain] = useState<BrainResponse | null>(null);
  const [interactions, setInteractions] = useState<InteractionsResponse | null>(null);
  const [analytics, setAnalytics] = useState<AnalyticsResponse | null>(null);
  const [ops, setOps] = useState<OpsResponse | null>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [isTriggering, setIsTriggering] = useState(false);
  const [trackedJob, setTrackedJob] = useState<TrackedJob | null>(null);
  const [trackedJobVideo, setTrackedJobVideo] = useState<TrackedJobVideoSummary | null>(null);

  const loadOverview = useCallback(async () => {
    const res = await fetch('/api/overview');
    if (res.ok) {
      const data = (await res.json()) as OverviewResponse;
      setOverview(data);
      if (data.activeGenerationJobs && data.activeGenerationJobs.length > 0) {
        setTrackedJob((prev) => {
          if (prev && (prev.status === 'pending' || prev.status === 'running')) {
            return prev;
          }
          return data.activeGenerationJobs![0];
        });
      }
    }
  }, []);

  const loadBrain = useCallback(async (pid: PersonaId) => {
    const res = await fetch(`/api/personas/${pid}/brain`);
    if (res.ok) {
      setBrain((await res.json()) as BrainResponse);
    }
  }, []);

  const loadAnalytics = useCallback(async () => {
    const res = await fetch('/api/analytics');
    if (res.ok) {
      setAnalytics((await res.json()) as AnalyticsResponse);
    }
  }, []);

  const loadOps = useCallback(async () => {
    const res = await fetch('/api/ops');
    if (res.ok) {
      setOps((await res.json()) as OpsResponse);
    }
  }, []);

  const loadSettings = useCallback(async () => {
    const res = await fetch('/api/settings');
    if (res.ok) {
      setSettings((await res.json()) as AppSettings);
    }
  }, []);

  const loadInteractions = useCallback(async () => {
    const res = await fetch('/api/interactions');
    if (res.ok) {
      setInteractions((await res.json()) as InteractionsResponse);
    }
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.all([loadOverview(), loadBrain(selectedPersona)])
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [loadOverview, loadBrain, selectedPersona]);

  useEffect(() => {
    if (activeTab === 'interactions') {
      loadInteractions();
    } else if (activeTab === 'analytics') {
      loadAnalytics();
    } else if (activeTab === 'ops') {
      loadOps();
    } else if (activeTab === 'settings') {
      loadSettings();
    }
  }, [activeTab, loadInteractions, loadAnalytics, loadOps, loadSettings]);

  useEffect(() => {
    if (!trackedJob) return;
    if (trackedJob.status !== 'pending' && trackedJob.status !== 'running') return;

    let cancelled = false;
    const poll = async () => {
      const res = await fetch(`/api/ops/jobs/${encodeURIComponent(trackedJob.id)}`);
      if (!res.ok || cancelled) return;
      const data = (await res.json()) as { job: TrackedJob; video: TrackedJobVideoSummary | null };
      if (cancelled) return;
      setTrackedJob(data.job);
      if (data.video) {
        setTrackedJobVideo(data.video);
      }
      if (data.job.status === 'completed' || data.job.status === 'dead_letter' || data.job.status === 'failed') {
        await Promise.all([
          loadOverview(),
          loadBrain(selectedPersona),
          loadOps(),
          loadAnalytics(),
          loadInteractions(),
        ]);
      }
    };

    const timer = setInterval(() => {
      void poll();
    }, 800);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [trackedJob, loadOverview, loadBrain, loadOps, loadAnalytics, loadInteractions, selectedPersona]);

  const handleTriggerJob = async (
    personaId: PersonaId,
    jobType: 'generate_video' | 'check_reactions' | 'fetch_comments' | 'sync_analytics'
  ) => {
    setIsTriggering(true);
    setNotice(null);
    try {
      const res = await fetch('/api/ops/trigger', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ personaId, jobType }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string; job?: TrackedJob };
      if (!res.ok) {
        setNotice(json.error || 'Failed to enqueue job.');
      } else {
        if ((jobType === 'generate_video' || jobType === 'check_reactions') && json.job) {
          setTrackedJob(json.job);
          setTrackedJobVideo(null);
        } else {
          setNotice(`Queued ${jobType} for ${personaId} (${json.job?.id}). Background worker processes every 3.5s.`);
        }
        await Promise.all([loadOverview(), loadOps(), loadBrain(selectedPersona)]);
      }
    } finally {
      setIsTriggering(false);
    }
  };

  const handleVideoDecision = async (
    videoId: string,
    decision: 'approved' | 'rejected',
    reviewer: string,
    note: string
  ) => {
    const res = await fetch(`/api/ops/videos/${videoId}/decision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision, reviewer, note }),
    });
    const json = (await res.json()) as { error?: string };
    if (!res.ok) {
      setNotice(json.error || 'Failed to record decision.');
    } else {
      setNotice(`Recorded ${decision} by ${reviewer} for ${videoId}.`);
      await Promise.all([loadOps(), loadOverview(), loadAnalytics(), loadBrain(selectedPersona)]);
    }
  };

  const handleCommentDecision = async (
    commentId: string,
    action: 'send' | 'reject' | 'redraft',
    replyText?: string
  ) => {
    const res = await fetch(`/api/ops/comments/${commentId}/decision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, replyText }),
    });
    const json = (await res.json()) as { error?: string };
    if (!res.ok) {
      setNotice(json.error || 'Comment action failed.');
    } else {
      setNotice(`Comment action (${action}) completed.`);
      await Promise.all([loadOps(), loadOverview()]);
    }
  };

  const handleSyncAll = async () => {
    setNotice(null);
    for (const pid of ['charlotte', 'james', 'milo'] as PersonaId[]) {
      await fetch('/api/ops/trigger', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ personaId: pid, jobType: 'sync_analytics' }),
      });
    }
    setNotice('Queued YouTube Analytics sync across all three channels.');
    await Promise.all([loadAnalytics(), loadOps()]);
  };

  const handleSaveSettings = async (next: AppSettings): Promise<{ ok: boolean; error?: string }> => {
    const res = await fetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(next),
    });
    const json = (await res.json()) as { ok?: boolean; settings?: AppSettings; error?: string };
    if (!res.ok || !json.settings) {
      return { ok: false, error: json.error || 'Failed to save settings.' };
    }
    setSettings(json.settings);
    await Promise.all([loadOverview(), loadOps(), loadBrain(selectedPersona), loadInteractions()]);
    return { ok: true };
  };

  const handleSaveOperatorName = async (operatorName: string): Promise<{ ok: boolean; error?: string }> => {
    const res = await fetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ operatorName }),
    });
    const json = (await res.json()) as { ok?: boolean; settings?: AppSettings; error?: string };
    if (!res.ok || !json.settings) {
      return { ok: false, error: json.error || 'Failed to update operator name.' };
    }
    setSettings(json.settings);
    await Promise.all([loadInteractions(), loadOps(), loadBrain(selectedPersona)]);
    return { ok: true };
  };

  const handleSendOperatorMessage = async (params: {
    personaId: PersonaId | 'all';
    operatorName: string;
    message: string;
  }) => {
    const res = await fetch('/api/interactions/message', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    const json = (await res.json()) as {
      ok?: boolean;
      error?: string;
      results?: Array<{ personaId: PersonaId; personaName: string; replyText: string | null; error?: string }>;
    };
    if (!res.ok || !json.ok) {
      return { ok: false, error: json.error || 'Failed to send message.' };
    }
    await Promise.all([loadInteractions(), loadBrain(selectedPersona), loadSettings(), loadOps()]);
    return { ok: true, results: json.results };
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <TopBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onTriggerEpisode={() => handleTriggerJob(selectedPersona, 'generate_video')}
        isTriggering={isTriggering}
      />

      <main className="max-w-[1360px] mx-auto px-6 py-6 space-y-6">
        {trackedJob && (
          <GenerationProgressBanner
            job={trackedJob}
            video={trackedJobVideo}
            onOpenOps={() => {
              setActiveTab('ops');
              void loadOps();
            }}
            onOpenBrain={(pid) => {
              setSelectedPersona(pid);
              setActiveTab('brain');
            }}
            onDismiss={() => {
              setTrackedJob(null);
              setTrackedJobVideo(null);
            }}
          />
        )}

        {notice && (
          <div
            role="status"
            className="px-4 py-3 bg-slate-900 border border-slate-800 rounded-md flex items-center justify-between gap-4 text-xs text-slate-200"
          >
            <span>{notice}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="text-slate-400 hover:text-slate-100 cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {activeTab === 'brain' && (
          <BrainView
            personas={overview?.personas ?? []}
            selectedPersona={selectedPersona}
            onSelectPersona={setSelectedPersona}
            brain={brain}
            loading={loading}
            onTriggerRun={(pid, jobType) => handleTriggerJob(pid, jobType)}
          />
        )}

        {activeTab === 'interactions' && (
          <InteractionsView
            data={interactions}
            loading={loading}
            onSendMessage={handleSendOperatorMessage}
            onSaveOperatorName={handleSaveOperatorName}
          />
        )}

        {activeTab === 'analytics' && (
          <AnalyticsView analytics={analytics} loading={loading} onSyncAll={handleSyncAll} />
        )}

        {activeTab === 'ops' && (
          <OpsView
            ops={ops}
            loading={loading}
            onVideoDecision={handleVideoDecision}
            onCommentDecision={handleCommentDecision}
            onTriggerJob={handleTriggerJob}
            onRefreshData={async () => {
              await Promise.all([loadOverview(), loadOps(), loadSettings()]);
            }}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsView
            settings={settings}
            personas={overview?.personas ?? []}
            loading={loading}
            onSaveSettings={handleSaveSettings}
            onRefreshOAuth={async () => {
              await Promise.all([loadOverview(), loadOps(), loadSettings()]);
            }}
          />
        )}
      </main>
    </div>
  );
}
