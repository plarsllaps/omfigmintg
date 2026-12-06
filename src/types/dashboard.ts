export type PersonaId = 'charlotte' | 'james' | 'milo';
export type ActiveTab = 'brain' | 'interactions' | 'analytics' | 'ops' | 'settings';

export interface VisualStyle {
  width: number;
  height: number;
  fps: number;
  backgroundColor: string;
  primaryColor: string;
  accentColor: string;
  secondaryColor: string;
  textColor: string;
  fontFamily: string;
  fontScale: number;
  shapeMotif: 'grid-nodes' | 'orbital-rings' | 'scan-bars';
  shapeDensity: number;
  motionSpeed: number;
  glitchIntensity: number;
  captionPosition: 'bottom' | 'center';
}

export interface PersonaOverview {
  id: PersonaId;
  name: string;
  trope: string;
  channelTitle: string;
  totalSubscribers: number;
  totalVideos: number;
  publishedVideos: number;
  totalViews: number;
  watchMinutes: number;
  avgRetentionPct: number;
  currentStyle: VisualStyle;
  ctxHook?: {
    code: string | null;
    layer: 'background' | 'overlay';
  };
  schedule: {
    videoCron: string;
    commentCron: string;
    reactionCron: string;
    analyticsCron: string;
  };
  youtubeConfigured: YouTubeChannelStatus;
}

export interface YouTubeChannelStatus {
  oauthClientConfigured: boolean;
  refreshTokenConfigured: boolean;
  tokenSource?: 'oauth_db' | 'env' | 'none';
  envVarName: string;
  channelId?: string | null;
  channelTitle?: string | null;
  totalSubscribers?: number;
  connectedAt?: string | null;
  lastRefreshedAt?: string | null;
  lastError?: string | null;
}

export type JobStage =
  | 'queued'
  | 'self_model'
  | 'scripting'
  | 'evolving'
  | 'tts'
  | 'rendering'
  | 'finalizing'
  | 'completed'
  | 'failed';

export interface TrackedJob {
  id: string;
  personaId: string;
  jobType: string;
  status: string;
  stage?: JobStage | null;
  stageDetail?: string | null;
  progressPct?: number;
  resultVideoId?: string | null;
  attempts: number;
  maxAttempts: number;
  nextRunAt?: string;
  lockedBy?: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TrackedJobVideoSummary {
  id: string;
  title: string;
  status: string;
  durationSec: number;
  ttsProvider: string;
  filePath: string | null;
}

export interface OverviewResponse {
  personas: PersonaOverview[];
  queues: {
    pendingApprovals: number;
    pendingComments: number;
    activeJobs: number;
  };
  activeGenerationJobs?: TrackedJob[];
  keyPoolCount: number;
}

export interface BrainRun {
  id: number;
  personaId: PersonaId;
  runKind: string;
  model: string;
  keyLabel: string;
  promptText: string;
  rawResponse: string;
  parsedJson: string | null;
  innerMonologue: string | null;
  promptTokens: number;
  outputTokens: number;
  latencyMs: number;
  status: 'success' | 'error';
  errorMessage: string | null;
  createdAt: string;
}

export interface BrainResponse {
  config: {
    id: PersonaId;
    name: string;
    trope: string;
    worldview: string;
    catchphrases: string[];
    relationships: Record<string, string>;
    voice: { geminiVoice: string; geminiStyle: string; piperModel: string };
    styleBounds: Record<string, [number, number]>;
    schedule: PersonaOverview['schedule'];
  };
  currentStyle: VisualStyle;
  currentCtxHook?: {
    code: string | null;
    layer: 'background' | 'overlay';
  };
  selfModel: Record<string, unknown>;
  brainRuns: BrainRun[];
  memories: Array<{ id: number; kind: string; topic: string; summary: string; createdAt: string }>;
  mailbox: Array<{
    id: number;
    fromPersonaId: PersonaId;
    toPersonaId: PersonaId;
    subject: string;
    body: string;
    isRead: number;
    createdAt: string;
  }>;
  styleChangelog: Array<{
    id: number;
    brainRunId: number | null;
    field: string;
    oldValue: string;
    newValue: string;
    reason: string;
    createdAt: string;
  }>;
  videos: Array<{
    id: string;
    brainRunId: number | null;
    title: string;
    status: string;
    durationSec: number;
    isReaction: number;
    filePath: string | null;
    ttsProvider: string;
    views: number;
    retentionPct: number;
    createdAt: string;
  }>;
}

export interface AnalyticsResponse {
  channels: Array<{
    personaId: PersonaId;
    name: string;
    trope: string;
    accentColor: string;
    channelTitle: string;
    totalSubscribers: number;
    totalVideos: number;
    publishedVideos: number;
    zeroTrafficVideos: number;
    views: number;
    watchMinutes: number;
    avgRetentionPct: number;
    likes: number;
    comments: number;
    subscribersDelta: number;
  }>;
  timeseries: Array<{
    personaId: PersonaId;
    date: string;
    views: number;
    watchMinutes: number;
    avgRetentionPct: number;
    likes: number;
    commentsCount: number;
    subscribersDelta: number;
  }>;
  videos: Array<{
    id: string;
    personaId: PersonaId;
    title: string;
    topic: string;
    durationSec: number;
    isReaction: number;
    filePath: string | null;
    ttsProvider: string;
    status: string;
    youtubeVideoId: string | null;
    approvedBy: string | null;
    rejectionReason: string | null;
    views: number;
    watchMinutes: number;
    retentionPct: number;
    likes: number;
    commentsCount: number;
    subscribersDelta: number;
    createdAt: string;
    publishedAt: string | null;
  }>;
}

export interface OpsResponse {
  operatorName?: string;
  approvalQueue: Array<{
    id: string;
    personaId: PersonaId;
    title: string;
    description: string;
    topic: string;
    durationSec: number;
    isReaction: number;
    inReplyToVideoId: string | null;
    filePath: string | null;
    ttsProvider: string;
    status: string;
    approvedBy: string | null;
    rejectionReason: string | null;
    createdAt: string;
  }>;
  approvalLogs: Array<{
    id: number;
    videoId: string;
    videoTitle: string | null;
    personaId: PersonaId;
    decision: string;
    reviewer: string;
    note: string | null;
    createdAt: string;
  }>;
  commentQueue: Array<{
    id: string;
    personaId: PersonaId;
    videoId: string;
    videoTitle: string | null;
    author: string;
    text: string;
    isSpam: number;
    spamReason: string | null;
    sentiment: string;
    replyStatus: string;
    proposedReply: string | null;
    replyError: string | null;
    createdAt: string;
    repliedAt: string | null;
  }>;
  keys: Array<{
    keyHash: string;
    keyLabel: string;
    status: string;
    cooldownUntil: string | null;
    requestsCount: number;
    tokensUsed: number;
    errorCount: number;
    lastError: string | null;
    lastUsedAt: string | null;
  }>;
  jobs: TrackedJob[];
  locks: Array<{
    lockKey: string;
    lockedBy: string;
    lockedAt: string;
    expiresAt: string;
  }>;
  systemEvents: Array<{
    id: number;
    personaId: string;
    eventType: string;
    severity: string;
    message: string;
    createdAt: string;
  }>;
  schedules: Array<{
    personaId: PersonaId;
    name: string;
    trope: string;
    schedule: PersonaOverview['schedule'];
    youtube: PersonaOverview['youtubeConfigured'];
  }>;
  schedulerEnabled: boolean;
}

export interface AppSettings {
  operatorName: string;
  enableScheduler: boolean;
  autoApproveUploads: boolean;
  autoReplyComments: boolean;
  allowCustomCtx: boolean;
  commentDailyReplyCap: number;
  reactionCooldownHours: number;
  reactionMaxChainDepth: number;
  piperBin: string;
  piperModel: string;
  youtubeRedirectUri: string;
  schedules: Record<PersonaId, PersonaOverview['schedule']>;
}

export interface InteractionTimelineItem {
  id: string;
  kind: 'operator_chat' | 'mailbox' | 'reaction_video' | 'comment' | 'approval' | 'system_event';
  timestamp: string;
  personaId: string;
  actor: string;
  target: string | null;
  title: string;
  body: string;
  meta?: string;
}

export interface InteractionsResponse {
  operatorName: string;
  operatorMessages: Array<{
    id: number;
    personaId: PersonaId;
    senderRole: 'operator' | 'persona';
    senderName: string;
    message: string;
    brainRunId: number | null;
    createdAt: string;
  }>;
  timeline: InteractionTimelineItem[];
}

