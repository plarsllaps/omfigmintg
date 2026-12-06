import { useEffect, useState } from 'react';
import type { PersonaId, YouTubeChannelStatus } from '../types/dashboard';

export interface OAuthChannelItem {
  personaId: PersonaId;
  name: string;
  trope: string;
  youtube: YouTubeChannelStatus;
}

interface YouTubeOAuthChannelsProps {
  channels: OAuthChannelItem[];
  onRefreshData: () => Promise<void>;
  compact?: boolean;
}

function shortDate(iso: string | null | undefined): string {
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

export function YouTubeOAuthChannels({ channels, onRefreshData, compact = false }: YouTubeOAuthChannelsProps) {
  const [busyPersona, setBusyPersona] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const origin = event.origin || '';
      const currentOrigin = typeof window !== 'undefined' ? window.location.origin : '';
      if (
        origin &&
        origin !== currentOrigin &&
        !origin.endsWith('.run.app') &&
        !origin.includes('localhost') &&
        !origin.includes('127.0.0.1')
      ) {
        return;
      }
      const data = event.data as {
        type?: string;
        personaName?: string;
        channelTitle?: string | null;
        error?: string;
      } | null;

      if (data?.type === 'YOUTUBE_OAUTH_SUCCESS') {
        setStatusBanner({
          kind: 'success',
          text: `Connected ${data.personaName || 'channel'}${data.channelTitle ? ` (${data.channelTitle})` : ''} and saved OAuth2 refresh token.`,
        });
        void onRefreshData();
      } else if (data?.type === 'YOUTUBE_OAUTH_ERROR') {
        setStatusBanner({
          kind: 'error',
          text: data.error || 'YouTube OAuth2 authorization failed.',
        });
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [onRefreshData]);

  const currentCallbackUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/api/oauth/youtube/callback` : '/api/oauth/youtube/callback';

  const handleConnectOAuth = async (personaId: PersonaId, name: string) => {
    setBusyPersona(`connect:${personaId}`);
    setStatusBanner(null);
    try {
      const res = await fetch(
        `/api/oauth/youtube/url?personaId=${encodeURIComponent(personaId)}&redirectUri=${encodeURIComponent(currentCallbackUrl)}`
      );
      const json = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !json.url) {
        setStatusBanner({
          kind: 'error',
          text: json.error || `Failed to start OAuth2 for ${name}.`,
        });
        return;
      }

      const popup = window.open(json.url, `youtube_oauth_${personaId}`, 'width=600,height=720');
      if (!popup) {
        setStatusBanner({
          kind: 'error',
          text: 'Popup was blocked by the browser. Please allow popups for this site and click Connect OAuth2 again.',
        });
      }
    } catch (err) {
      setStatusBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Network error starting OAuth2 flow.',
      });
    } finally {
      setBusyPersona(null);
    }
  };

  const handleRefreshToken = async (personaId: PersonaId, name: string) => {
    setBusyPersona(`refresh:${personaId}`);
    setStatusBanner(null);
    try {
      const res = await fetch('/api/oauth/youtube/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ personaId }),
      });
      const json = (await res.json()) as { ok?: boolean; status?: YouTubeChannelStatus; error?: string };
      if (!res.ok || !json.ok) {
        setStatusBanner({
          kind: 'error',
          text: json.error || `Failed to refresh OAuth2 token for ${name}.`,
        });
      } else {
        setStatusBanner({
          kind: 'success',
          text: `Refreshed OAuth2 access token for ${name}${json.status?.channelTitle ? ` (${json.status.channelTitle})` : ''}.`,
        });
        await onRefreshData();
      }
    } catch (err) {
      setStatusBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Network error refreshing token.',
      });
    } finally {
      setBusyPersona(null);
    }
  };

  const handleDisconnect = async (personaId: PersonaId, name: string) => {
    setBusyPersona(`disconnect:${personaId}`);
    setStatusBanner(null);
    try {
      const res = await fetch(`/api/oauth/youtube/${encodeURIComponent(personaId)}`, {
        method: 'DELETE',
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        setStatusBanner({
          kind: 'error',
          text: json.error || `Failed to disconnect ${name}.`,
        });
      } else {
        setStatusBanner({
          kind: 'success',
          text: `Removed saved OAuth2 refresh token for ${name}.`,
        });
        await onRefreshData();
      }
    } finally {
      setBusyPersona(null);
    }
  };

  const anyClientMissing = channels.some((c) => !c.youtube.oauthClientConfigured);

  return (
    <div className="space-y-4">
      {statusBanner && (
        <div
          role={statusBanner.kind === 'error' ? 'alert' : 'status'}
          className={`px-4 py-3 rounded-md border text-xs flex items-center justify-between gap-3 ${
            statusBanner.kind === 'error'
              ? 'bg-red-950/60 border-red-800/70 text-red-200'
              : 'bg-emerald-950/60 border-emerald-800/70 text-emerald-200'
          }`}
        >
          <span>{statusBanner.text}</span>
          <button
            type="button"
            onClick={() => setStatusBanner(null)}
            className="text-current opacity-75 hover:opacity-100 cursor-pointer shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {anyClientMissing && !compact && (
        <div className="px-4 py-3 bg-slate-900/70 border border-slate-800 rounded-md text-xs text-slate-400 space-y-1">
          <p className="font-medium text-slate-200">
            Set <span className="font-mono text-slate-100">YOUTUBE_CLIENT_ID</span> and <span className="font-mono text-slate-100">YOUTUBE_CLIENT_SECRET</span> in <span className="font-mono text-slate-100">.env</span> once, then authorize each mind individually below.
          </p>
          <p className="font-mono text-[11px] text-slate-400 break-all">
            Authorized Redirect URI: {currentCallbackUrl}
          </p>
        </div>
      )}

      <div className="divide-y divide-slate-800 border border-slate-800 rounded-lg bg-slate-900 overflow-hidden">
        {channels.map((ch) => {
          const yt = ch.youtube;
          const isConnected = yt.refreshTokenConfigured;
          const isDbToken = yt.tokenSource === 'oauth_db';
          const statusLabel = isConnected
            ? isDbToken
              ? 'Connected (OAuth2)'
              : 'Connected (.env)'
            : 'Not connected';

          return (
            <div key={ch.personaId} className="p-4 sm:px-6 flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1 min-w-[220px]">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-slate-100">{ch.name}</span>
                  <span className="text-xs text-slate-400">{ch.trope}</span>
                  <span
                    className={`text-[11px] font-mono px-2 py-0.5 rounded border ${
                      isConnected
                        ? 'bg-emerald-950/60 border-emerald-800/70 text-emerald-300'
                        : 'bg-slate-950 border-slate-700 text-slate-400'
                    }`}
                  >
                    {statusLabel}
                  </span>
                </div>
                <p className="text-xs text-slate-400 font-mono tabular-nums">
                  {yt.channelTitle ? `Channel: ${yt.channelTitle}` : `Fallback env: ${yt.envVarName}`}
                  {yt.lastRefreshedAt ? ` · Refreshed ${shortDate(yt.lastRefreshedAt)}` : ''}
                </p>
                {yt.lastError && (
                  <p className="text-xs text-red-400 font-mono">Last token error: {yt.lastError}</p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={busyPersona !== null}
                  aria-label={`${isConnected ? 'Re-authorize' : 'Connect'} YouTube OAuth2 for ${ch.name}`}
                  onClick={() => handleConnectOAuth(ch.personaId, ch.name)}
                  className="px-3 py-1.5 text-xs font-medium bg-slate-100 text-slate-950 rounded-md hover:bg-white disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  {busyPersona === `connect:${ch.personaId}`
                    ? 'Opening...'
                    : isConnected
                    ? 'Re-authorize OAuth2'
                    : 'Connect OAuth2'}
                </button>

                <button
                  type="button"
                  disabled={busyPersona !== null || !isConnected}
                  aria-label={`Refresh YouTube token for ${ch.name}`}
                  onClick={() => handleRefreshToken(ch.personaId, ch.name)}
                  className="px-3 py-1.5 text-xs font-medium bg-slate-800 border border-slate-700 text-slate-200 rounded-md hover:bg-slate-700 disabled:opacity-45 cursor-pointer whitespace-nowrap"
                >
                  {busyPersona === `refresh:${ch.personaId}` ? 'Refreshing...' : 'Refresh Token'}
                </button>

                {isDbToken && (
                  <button
                    type="button"
                    disabled={busyPersona !== null}
                    aria-label={`Disconnect YouTube OAuth2 for ${ch.name}`}
                    onClick={() => handleDisconnect(ch.personaId, ch.name)}
                    className="px-2.5 py-1.5 text-xs font-medium bg-red-950/50 border border-red-800/70 text-red-300 rounded-md hover:bg-red-900/60 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                  >
                    {busyPersona === `disconnect:${ch.personaId}` ? 'Clearing...' : 'Disconnect'}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
