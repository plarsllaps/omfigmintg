import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import { getPersonaConfig } from '../config/personas';
import { getDataDir } from '../db/index';
import type { PersonaId, VideoRecord } from '../types';
import { canReplyToday, evaluateCommentSafety } from './commentFilter';
import type { GeminiService } from './geminiClient';
import { buildSelfModel } from './selfModel';
import { getSettings } from './settingsService';

export const YOUTUBE_OAUTH_SCOPES = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube.force-ssl',
  'https://www.googleapis.com/auth/yt-analytics.readonly',
  'https://www.googleapis.com/auth/youtube.readonly',
];

export interface ChannelTokenStatus {
  oauthClientConfigured: boolean;
  refreshTokenConfigured: boolean;
  tokenSource: 'oauth_db' | 'env' | 'none';
  envVarName: string;
  channelId: string | null;
  channelTitle: string | null;
  totalSubscribers: number;
  connectedAt: string | null;
  lastRefreshedAt: string | null;
  lastError: string | null;
}

interface PendingOAuthState {
  personaId: PersonaId;
  redirectUri: string;
  createdAt: number;
}

const OAUTH_STATE_TTL_MS = 15 * 60_000;

export class YouTubeService {
  private readonly pendingStates = new Map<string, PendingOAuthState>();

  constructor(private readonly db: Database.Database) {}

  private prunePendingStates(): void {
    const cutoff = Date.now() - OAUTH_STATE_TTL_MS;
    for (const [k, v] of this.pendingStates.entries()) {
      if (v.createdAt < cutoff) {
        this.pendingStates.delete(k);
      }
    }
    if (this.pendingStates.size > 200) {
      const keys = Array.from(this.pendingStates.keys()).slice(0, this.pendingStates.size - 100);
      for (const k of keys) this.pendingStates.delete(k);
    }
  }

  private static isPrivateOrLocalHost(host: string): boolean {
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '[::1]' ||
      host.endsWith('.run.app') ||
      host.endsWith('.local') ||
      host.endsWith('.lan') ||
      host.endsWith('.nip.io') ||
      host.endsWith('.sslip.io') ||
      host.endsWith('.ts.net')
    ) {
      return true;
    }
    // RFC1918 private IPv4 ranges (10.0.0.0/8, 192.168.0.0/16, 172.16.0.0/12)
    const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (!ipv4) return false;
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    const c = Number(ipv4[3]);
    const d = Number(ipv4[4]);
    if ([a, b, c, d].some((n) => n < 0 || n > 255)) return false;
    return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
  }

  validateOAuthRedirectUri(requestedRedirectUri?: string, requestHostHeader?: string): string {
    const configured = getSettings(this.db).youtubeRedirectUri;
    if (!requestedRedirectUri || !requestedRedirectUri.trim()) {
      return configured;
    }

    const parsed = new URL(requestedRedirectUri.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('OAuth redirect URI must use http or https.');
    }
    const cleanPath = parsed.pathname.replace(/\/+$/, '');
    if (cleanPath !== '/api/oauth/youtube/callback') {
      throw new Error('OAuth redirect URI path must end with /api/oauth/youtube/callback.');
    }

    const allowedHosts = new Set<string>(['localhost', '127.0.0.1', '::1', '[::1]']);
    try {
      allowedHosts.add(new URL(configured).hostname.toLowerCase());
    } catch {
      // ignore
    }
    if (process.env.APP_URL && /^https?:\/\//i.test(process.env.APP_URL)) {
      try {
        allowedHosts.add(new URL(process.env.APP_URL).hostname.toLowerCase());
      } catch {
        // ignore
      }
    }
    if (requestHostHeader) {
      const firstHost = requestHostHeader.split(',')[0]?.trim();
      if (firstHost) {
        try {
          allowedHosts.add(new URL(`http://${firstHost}`).hostname.toLowerCase());
        } catch {
          // ignore
        }
      }
    }

    const host = parsed.hostname.toLowerCase();
    if (!allowedHosts.has(host) && !YouTubeService.isPrivateOrLocalHost(host)) {
      throw new Error(`Untrusted OAuth redirect host: ${host}`);
    }

    return `${parsed.origin}/api/oauth/youtube/callback`;
  }

  getStoredRefreshToken(personaId: PersonaId): { token: string | null; source: 'oauth_db' | 'env' | 'none' } {
    const cfg = getPersonaConfig(personaId);
    const row = this.db
      .prepare(`SELECT youtube_refresh_token AS dbToken FROM personas_state WHERE persona_id = ?`)
      .get(personaId) as { dbToken: string | null } | undefined;

    if (row?.dbToken && row.dbToken.trim()) {
      return { token: row.dbToken.trim(), source: 'oauth_db' };
    }
    const envVal = cfg.channelEnvKey ? process.env[cfg.channelEnvKey]?.trim() : '';
    if (envVal) {
      return { token: envVal, source: 'env' };
    }
    return { token: null, source: 'none' };
  }

  getChannelTokenStatus(personaId: PersonaId): ChannelTokenStatus {
    const cfg = getPersonaConfig(personaId);
    const clientConfigured = Boolean(process.env.YOUTUBE_CLIENT_ID && process.env.YOUTUBE_CLIENT_SECRET);
    const stored = this.getStoredRefreshToken(personaId);

    const state = this.db
      .prepare(
        `SELECT channel_id AS channelId,
                channel_title AS channelTitle,
                total_subscribers AS totalSubscribers,
                youtube_connected_at AS connectedAt,
                youtube_last_refreshed_at AS lastRefreshedAt,
                youtube_last_error AS lastError
         FROM personas_state
         WHERE persona_id = ?`
      )
      .get(personaId) as
      | {
          channelId: string | null;
          channelTitle: string | null;
          totalSubscribers: number;
          connectedAt: string | null;
          lastRefreshedAt: string | null;
          lastError: string | null;
        }
      | undefined;

    return {
      oauthClientConfigured: clientConfigured,
      refreshTokenConfigured: Boolean(stored.token),
      tokenSource: stored.source,
      envVarName: cfg.channelEnvKey,
      channelId: state?.channelId ?? null,
      channelTitle: state?.channelTitle ?? null,
      totalSubscribers: state?.totalSubscribers ?? 0,
      connectedAt: state?.connectedAt ?? null,
      lastRefreshedAt: state?.lastRefreshedAt ?? null,
      lastError: state?.lastError ?? null,
    };
  }

  saveChannelRefreshToken(
    personaId: PersonaId,
    refreshToken: string,
    scope?: string
  ): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE personas_state
         SET youtube_refresh_token = ?,
             youtube_token_scope = ?,
             youtube_connected_at = ?,
             youtube_last_refreshed_at = ?,
             youtube_last_error = NULL,
             updated_at = ?
         WHERE persona_id = ?`
      )
      .run(refreshToken.trim(), scope ?? null, now, now, now, personaId);
  }

  clearChannelRefreshToken(personaId: PersonaId): ChannelTokenStatus {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE personas_state
         SET youtube_refresh_token = NULL,
             youtube_token_scope = NULL,
             youtube_connected_at = NULL,
             youtube_last_refreshed_at = NULL,
             youtube_last_error = NULL,
             updated_at = ?
         WHERE persona_id = ?`
      )
      .run(now, personaId);
    return this.getChannelTokenStatus(personaId);
  }

  buildOAuthConsentUrl(
    personaId: PersonaId,
    requestedRedirectUri?: string,
    requestHostHeader?: string
  ): { url: string; redirectUri: string } {
    const clientId = process.env.YOUTUBE_CLIENT_ID;
    const clientSecret = process.env.YOUTUBE_CLIENT_SECRET;
    if (!clientId || !clientSecret) {
      throw new Error(
        'YOUTUBE_CLIENT_ID and YOUTUBE_CLIENT_SECRET are not configured in .env. Add them before launching YouTube OAuth2.'
      );
    }

    this.prunePendingStates();
    const redirectUri = this.validateOAuthRedirectUri(requestedRedirectUri, requestHostHeader);
    const stateToken = crypto.randomBytes(24).toString('hex');
    this.pendingStates.set(stateToken, {
      personaId,
      redirectUri,
      createdAt: Date.now(),
    });

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      access_type: 'offline',
      prompt: 'consent',
      include_granted_scopes: 'true',
      scope: YOUTUBE_OAUTH_SCOPES.join(' '),
      state: stateToken,
    });
    return {
      url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
      redirectUri,
    };
  }

  async exchangeAuthCode(
    code: string,
    redirectUriOverride?: string
  ): Promise<{ accessToken?: string; refreshToken?: string; scope?: string }> {
    const clientId = process.env.YOUTUBE_CLIENT_ID;
    const clientSecret = process.env.YOUTUBE_CLIENT_SECRET;
    const redirectUri = redirectUriOverride || getSettings(this.db).youtubeRedirectUri;
    if (!clientId || !clientSecret) {
      throw new Error('YOUTUBE_CLIENT_ID and YOUTUBE_CLIENT_SECRET must be set.');
    }

    const body = new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    });

    const resp = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
    const json = (await resp.json()) as {
      access_token?: string;
      refresh_token?: string;
      scope?: string;
      error_description?: string;
      error?: string;
    };
    if (!resp.ok) {
      throw new Error(json.error_description || json.error || `OAuth code exchange failed (${resp.status})`);
    }
    return {
      accessToken: json.access_token,
      refreshToken: json.refresh_token,
      scope: json.scope,
    };
  }

  async completeOAuthCallback(params: {
    code: string;
    state: string;
  }): Promise<{
    personaId: PersonaId;
    personaName: string;
    channelTitle: string | null;
    savedRefreshToken: boolean;
  }> {
    this.prunePendingStates();
    const pending = this.pendingStates.get(params.state);
    if (!pending) {
      throw new Error('OAuth state expired or invalid. Please click Connect OAuth2 again.');
    }
    this.pendingStates.delete(params.state);

    const cfg = getPersonaConfig(pending.personaId);
    const tokens = await this.exchangeAuthCode(params.code, pending.redirectUri);

    const existing = this.getStoredRefreshToken(pending.personaId);
    const tokenToPersist = tokens.refreshToken || (existing.source === 'oauth_db' ? existing.token : null);
    if (!tokenToPersist) {
      throw new Error(
        `Google did not return a refresh_token for ${cfg.name}. Revoke prior app access in your Google Account and reconnect with prompt=consent.`
      );
    }

    this.saveChannelRefreshToken(pending.personaId, tokenToPersist, tokens.scope);

    let channelTitle: string | null = null;
    if (tokens.accessToken) {
      const ch = await this.fetchAndUpdateChannelMetadata(pending.personaId, tokens.accessToken);
      channelTitle = ch?.channelTitle ?? null;
    }

    this.db
      .prepare(
        `INSERT INTO system_events (persona_id, event_type, severity, message, created_at)
         VALUES (?, 'youtube_oauth_connected', 'info', ?, ?)`
      )
      .run(
        pending.personaId,
        `Connected YouTube OAuth2 for ${cfg.name}${channelTitle ? ` (${channelTitle})` : ''} and saved refresh token to SQLite.`,
        new Date().toISOString()
      );

    return {
      personaId: pending.personaId,
      personaName: cfg.name,
      channelTitle,
      savedRefreshToken: Boolean(tokenToPersist),
    };
  }

  private async fetchAndUpdateChannelMetadata(
    personaId: PersonaId,
    accessToken: string
  ): Promise<{ channelId: string; channelTitle: string | null; totalSubscribers: number } | null> {
    const chResp = await fetch(
      'https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&mine=true',
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (!chResp.ok) return null;
    const chJson = (await chResp.json()) as {
      items?: Array<{ id: string; snippet?: { title?: string }; statistics?: { subscriberCount?: string } }>;
    };
    const ch = chJson.items?.[0];
    if (!ch) return null;

    const channelTitle = ch.snippet?.title ?? null;
    const totalSubscribers = Number(ch.statistics?.subscriberCount ?? 0);
    this.db
      .prepare(
        `UPDATE personas_state
         SET channel_id = ?, channel_title = ?, total_subscribers = ?, updated_at = ?
         WHERE persona_id = ?`
      )
      .run(ch.id, channelTitle, totalSubscribers, new Date().toISOString(), personaId);

    return { channelId: ch.id, channelTitle, totalSubscribers };
  }

  async refreshChannelToken(personaId: PersonaId): Promise<ChannelTokenStatus> {
    const accessToken = await this.getAccessToken(personaId);
    await this.fetchAndUpdateChannelMetadata(personaId, accessToken);
    return this.getChannelTokenStatus(personaId);
  }

  private async getAccessToken(personaId: PersonaId): Promise<string> {
    const cfg = getPersonaConfig(personaId);
    const clientId = process.env.YOUTUBE_CLIENT_ID;
    const clientSecret = process.env.YOUTUBE_CLIENT_SECRET;
    const stored = this.getStoredRefreshToken(personaId);

    if (!clientId || !clientSecret || !stored.token) {
      throw new Error(
        `YouTube OAuth not configured for ${cfg.name}. Connect via OAuth2 in Settings/Ops or set YOUTUBE_CLIENT_ID, YOUTUBE_CLIENT_SECRET, and ${cfg.channelEnvKey}.`
      );
    }

    const body = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: stored.token,
      grant_type: 'refresh_token',
    });

    const resp = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
    const json = (await resp.json()) as { access_token?: string; error_description?: string; error?: string };
    const now = new Date().toISOString();
    if (!resp.ok || !json.access_token) {
      const errMsg = json.error_description || json.error || `Failed to refresh YouTube OAuth token (${resp.status})`;
      this.db
        .prepare(`UPDATE personas_state SET youtube_last_error = ?, updated_at = ? WHERE persona_id = ?`)
        .run(errMsg.slice(0, 300), now, personaId);
      throw new Error(errMsg);
    }

    this.db
      .prepare(`UPDATE personas_state SET youtube_last_refreshed_at = ?, youtube_last_error = NULL, updated_at = ? WHERE persona_id = ?`)
      .run(now, now, personaId);

    return json.access_token;
  }

  async uploadApprovedVideo(videoId: string): Promise<{ youtubeVideoId: string }> {
    const video = this.db
      .prepare(
        `SELECT id, persona_id AS personaId, title, description, file_path AS filePath, status
         FROM videos WHERE id = ?`
      )
      .get(videoId) as Pick<VideoRecord, 'id' | 'personaId' | 'title' | 'description' | 'filePath' | 'status'> | undefined;

    if (!video) throw new Error(`Video ${videoId} not found`);
    if (!video.filePath) throw new Error(`Video ${videoId} has no rendered MP4 file`);

    const dataDir = getDataDir();
    const videosDir = path.resolve(dataDir, 'videos');
    const resolvedMp4 = path.resolve(dataDir, video.filePath);
    if (!resolvedMp4.startsWith(videosDir + path.sep) || !fs.existsSync(resolvedMp4)) {
      throw new Error(`Rendered MP4 file missing for ${videoId}`);
    }

    try {
      const token = await this.getAccessToken(video.personaId);
      const stat = fs.statSync(resolvedMp4);
      const metadata = {
        snippet: {
          title: video.title.slice(0, 100),
          description: video.description.slice(0, 4500),
          categoryId: '22',
        },
        status: {
          privacyStatus: 'public',
          selfDeclaredMadeForKids: false,
        },
      };

      const initResp = await fetch(
        'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json; charset=UTF-8',
            'X-Upload-Content-Length': String(stat.size),
            'X-Upload-Content-Type': 'video/mp4',
          },
          body: JSON.stringify(metadata),
        }
      );

      if (!initResp.ok) {
        const errText = await initResp.text();
        throw new Error(`YouTube resumable upload init failed (${initResp.status}): ${errText.slice(0, 240)}`);
      }

      const uploadUrl = initResp.headers.get('location');
      if (!uploadUrl) {
        throw new Error('YouTube API did not return an upload Location header');
      }

      const fileBytes = fs.readFileSync(resolvedMp4);
      const putResp = await fetch(uploadUrl, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'video/mp4',
          'Content-Length': String(fileBytes.length),
        },
        body: fileBytes,
      });

      if (!putResp.ok) {
        const errText = await putResp.text();
        throw new Error(`YouTube video upload failed (${putResp.status}): ${errText.slice(0, 240)}`);
      }

      const uploaded = (await putResp.json()) as { id: string };
      const now = new Date().toISOString();
      this.db
        .prepare(`UPDATE videos SET status = 'published', youtube_video_id = ?, published_at = ? WHERE id = ?`)
        .run(uploaded.id, now, video.id);

      return { youtubeVideoId: uploaded.id };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.db.prepare(`UPDATE videos SET status = 'upload_failed' WHERE id = ?`).run(video.id);
      this.db
        .prepare(
          `INSERT INTO system_events (persona_id, event_type, severity, message, created_at)
           VALUES (?, 'upload_failed', 'error', ?, ?)`
        )
        .run(video.personaId, `Upload failed for "${video.title}": ${msg}`, new Date().toISOString());
      throw err;
    }
  }

  async syncAnalyticsForPersona(personaId: PersonaId): Promise<{ synced: boolean; reason?: string }> {
    const tokenStatus = this.getChannelTokenStatus(personaId);
    if (!tokenStatus.oauthClientConfigured || !tokenStatus.refreshTokenConfigured) {
      return {
        synced: false,
        reason: `YouTube OAuth not configured (${tokenStatus.envVarName})`,
      };
    }

    const token = await this.getAccessToken(personaId);
    const today = new Date().toISOString().slice(0, 10);
    const start = new Date(Date.now() - 14 * 86400_000).toISOString().slice(0, 10);

    // 1. Channel info (subscribers)
    const chResp = await fetch(
      'https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&mine=true',
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (chResp.ok) {
      const chJson = (await chResp.json()) as {
        items?: Array<{ id: string; snippet?: { title?: string }; statistics?: { subscriberCount?: string } }>;
      };
      const ch = chJson.items?.[0];
      if (ch) {
        this.db
          .prepare(
            `UPDATE personas_state SET channel_id = ?, channel_title = ?, total_subscribers = ?, updated_at = ? WHERE persona_id = ?`
          )
          .run(
            ch.id,
            ch.snippet?.title ?? null,
            Number(ch.statistics?.subscriberCount ?? 0),
            new Date().toISOString(),
            personaId
          );
      }
    }

    // 2. Per-video statistics from YouTube Data API
    const ytVideos = this.db
      .prepare(`SELECT id, youtube_video_id AS youtubeVideoId FROM videos WHERE persona_id = ? AND youtube_video_id IS NOT NULL`)
      .all(personaId) as Array<{ id: string; youtubeVideoId: string }>;

    if (ytVideos.length > 0) {
      const ids = ytVideos.map((v) => v.youtubeVideoId).slice(0, 50).join(',');
      const vResp = await fetch(
        `https://www.googleapis.com/youtube/v3/videos?part=statistics&id=${encodeURIComponent(ids)}`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (vResp.ok) {
        const vJson = (await vResp.json()) as {
          items?: Array<{
            id: string;
            statistics?: { viewCount?: string; likeCount?: string; commentCount?: string };
          }>;
        };
        const updateVid = this.db.prepare(
          `UPDATE videos SET views = ?, likes = ?, comments_count = ? WHERE youtube_video_id = ?`
        );
        for (const item of vJson.items ?? []) {
          updateVid.run(
            Number(item.statistics?.viewCount ?? 0),
            Number(item.statistics?.likeCount ?? 0),
            Number(item.statistics?.commentCount ?? 0),
            item.id
          );
        }
      }
    }

    // 3. Daily metrics from YouTube Analytics API v2
    const analyticsUrl =
      `https://youtubeanalytics.googleapis.com/v2/reports?ids=channel==MINE` +
      `&startDate=${start}&endDate=${today}` +
      `&metrics=views,estimatedMinutesWatched,averageViewPercentage,likes,comments,subscribersGained,subscribersLost` +
      `&dimensions=day&sort=day`;

    const aResp = await fetch(analyticsUrl, { headers: { Authorization: `Bearer ${token}` } });
    if (!aResp.ok) {
      const txt = await aResp.text();
      throw new Error(`YouTube Analytics API error (${aResp.status}): ${txt.slice(0, 240)}`);
    }

    const aJson = (await aResp.json()) as { rows?: Array<[string, number, number, number, number, number, number, number]> };
    const upsertSnap = this.db.prepare(`
      INSERT INTO analytics_snapshots (persona_id, snapshot_date, views, watch_minutes, avg_retention_pct, likes, comments_count, subscribers_delta, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(persona_id, snapshot_date) DO UPDATE SET
        views = excluded.views,
        watch_minutes = excluded.watch_minutes,
        avg_retention_pct = excluded.avg_retention_pct,
        likes = excluded.likes,
        comments_count = excluded.comments_count,
        subscribers_delta = excluded.subscribers_delta,
        created_at = excluded.created_at
    `);

    const now = new Date().toISOString();
    for (const row of aJson.rows ?? []) {
      const [dateStr, views, watchMins, avgRet, likes, comments, gained, lost] = row;
      upsertSnap.run(personaId, dateStr, views, watchMins, avgRet, likes, comments, gained - lost, now);
    }

    return { synced: true };
  }

  async fetchAndDraftComments(personaId: PersonaId, gemini: GeminiService): Promise<{ fetched: number; drafted: number }> {
    const tokenStatus = this.getChannelTokenStatus(personaId);
    if (!tokenStatus.oauthClientConfigured || !tokenStatus.refreshTokenConfigured) {
      return { fetched: 0, drafted: 0 };
    }

    const token = await this.getAccessToken(personaId);
    const chState = this.db
      .prepare(`SELECT channel_id AS channelId FROM personas_state WHERE persona_id = ?`)
      .get(personaId) as { channelId: string | null } | undefined;

    if (!chState?.channelId) {
      await this.syncAnalyticsForPersona(personaId);
    }

    const updatedState = this.db
      .prepare(`SELECT channel_id AS channelId FROM personas_state WHERE persona_id = ?`)
      .get(personaId) as { channelId: string | null } | undefined;

    if (!updatedState?.channelId) {
      return { fetched: 0, drafted: 0 };
    }

    const resp = await fetch(
      `https://www.googleapis.com/youtube/v3/commentThreads?part=snippet&allThreadsRelatedToChannelId=${encodeURIComponent(
        updatedState.channelId
      )}&maxResults=20&order=time`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!resp.ok) {
      const txt = await resp.text();
      throw new Error(`YouTube commentThreads.list error (${resp.status}): ${txt.slice(0, 240)}`);
    }

    const json = (await resp.json()) as {
      items?: Array<{
        id: string;
        snippet?: {
          videoId?: string;
          topLevelComment?: {
            id?: string;
            snippet?: { authorDisplayName?: string; textOriginal?: string; publishedAt?: string };
          };
        };
      }>;
    };

    const appSettings = getSettings(this.db);
    const dailyCap = appSettings.commentDailyReplyCap;
    const todayPrefix = new Date().toISOString().slice(0, 10);
    let repliesToday = (
      this.db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM comments
           WHERE persona_id = ? AND reply_status IN ('sent', 'pending_approval') AND created_at LIKE ?`
        )
        .get(personaId, `${todayPrefix}%`) as { cnt: number }
    ).cnt;

    const cfg = getPersonaConfig(personaId);
    const selfModel = buildSelfModel(this.db, personaId);
    let fetched = 0;
    let drafted = 0;

    for (const item of json.items ?? []) {
      const top = item.snippet?.topLevelComment;
      const ytCommentId = top?.id || item.id;
      const exists = this.db
        .prepare(`SELECT id FROM comments WHERE youtube_comment_id = ?`)
        .get(ytCommentId);
      if (exists) continue;

      const author = top?.snippet?.authorDisplayName || 'Viewer';
      const text = top?.snippet?.textOriginal || '';
      const ytVideoId = item.snippet?.videoId || '';
      const localVideo = this.db
        .prepare(`SELECT id FROM videos WHERE youtube_video_id = ?`)
        .get(ytVideoId) as { id: string } | undefined;

      const safety = evaluateCommentSafety(text);
      const commentId = `cmt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      fetched++;

      if (safety.isSpam || !canReplyToday(repliesToday, dailyCap)) {
        this.db
          .prepare(
            `INSERT INTO comments (id, persona_id, video_id, youtube_comment_id, author, text, is_spam, spam_reason, sentiment, reply_status, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'skipped', ?)`
          )
          .run(
            commentId,
            personaId,
            localVideo?.id || ytVideoId || 'external',
            ytCommentId,
            author,
            text,
            safety.isSpam ? 1 : 0,
            safety.reason ?? (canReplyToday(repliesToday, dailyCap) ? null : 'Daily reply cap reached'),
            safety.sentiment,
            top?.snippet?.publishedAt || new Date().toISOString()
          );
        continue;
      }

      const prompt = [
        `You are ${cfg.name} (${cfg.trope}).`,
        `A viewer (${author}) left this comment: "${text}"`,
        `Your current stats: ${selfModel.ownAnalytics.totalViews} views across ${selfModel.ownAnalytics.publishedVideos} published videos.`,
        `Decide whether to reply (1-2 sentences max, strictly in character, never invent stats).`,
      ].join('\n');

      const draft = await gemini.generateCommentReply({
        personaId,
        systemInstruction: `Stay in character as ${cfg.name}. Output JSON {shouldReply, replyText}.`,
        promptText: prompt,
      });

      if (draft.shouldReply && draft.replyText.trim()) {
        repliesToday++;
        drafted++;
        this.db
          .prepare(
            `INSERT INTO comments (id, persona_id, video_id, youtube_comment_id, author, text, is_spam, sentiment, reply_status, proposed_reply, created_at)
             VALUES (?, ?, ?, ?, ?, ?, 0, ?, 'pending_approval', ?, ?)`
          )
          .run(
            commentId,
            personaId,
            localVideo?.id || ytVideoId || 'external',
            ytCommentId,
            author,
            text,
            safety.sentiment,
            draft.replyText.slice(0, 500),
            top?.snippet?.publishedAt || new Date().toISOString()
          );

        if (appSettings.autoReplyComments) {
          await this.sendCommentReply(commentId);
        }
      } else {
        this.db
          .prepare(
            `INSERT INTO comments (id, persona_id, video_id, youtube_comment_id, author, text, is_spam, sentiment, reply_status, created_at)
             VALUES (?, ?, ?, ?, ?, ?, 0, ?, 'skipped', ?)`
          )
          .run(
            commentId,
            personaId,
            localVideo?.id || ytVideoId || 'external',
            ytCommentId,
            author,
            text,
            safety.sentiment,
            top?.snippet?.publishedAt || new Date().toISOString()
          );
      }
    }

    return { fetched, drafted };
  }

  async sendCommentReply(commentId: string, overrideText?: string): Promise<{ sentToYouTube: boolean }> {
    const row = this.db
      .prepare(
        `SELECT id, persona_id AS personaId, youtube_comment_id AS youtubeCommentId, proposed_reply AS proposedReply
         FROM comments WHERE id = ?`
      )
      .get(commentId) as
      | { id: string; personaId: PersonaId; youtubeCommentId: string | null; proposedReply: string | null }
      | undefined;

    if (!row) throw new Error('Comment not found');
    const replyText = (overrideText ?? row.proposedReply ?? '').trim();
    if (!replyText) throw new Error('Reply text cannot be empty');

    if (!row.youtubeCommentId) {
      // Seeded/local comment without an external YouTube ID: mark sent locally
      this.db
        .prepare(`UPDATE comments SET proposed_reply = ?, reply_status = 'sent', replied_at = ? WHERE id = ?`)
        .run(replyText, new Date().toISOString(), commentId);
      return { sentToYouTube: false };
    }

    const token = await this.getAccessToken(row.personaId);
    const resp = await fetch('https://www.googleapis.com/youtube/v3/comments?part=snippet', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        snippet: {
          parentId: row.youtubeCommentId,
          textOriginal: replyText,
        },
      }),
    });

    if (!resp.ok) {
      const errText = await resp.text();
      this.db
        .prepare(`UPDATE comments SET reply_status = 'failed', reply_error = ? WHERE id = ?`)
        .run(errText.slice(0, 300), commentId);
      throw new Error(`YouTube comments.insert failed (${resp.status}): ${errText.slice(0, 200)}`);
    }

    this.db
      .prepare(`UPDATE comments SET proposed_reply = ?, reply_status = 'sent', reply_error = NULL, replied_at = ? WHERE id = ?`)
      .run(replyText, new Date().toISOString(), commentId);

    return { sentToYouTube: true };
  }
}
