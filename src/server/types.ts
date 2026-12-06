export type PersonaId = 'charlotte' | 'james' | 'milo';

export type ShapeMotif = 'grid-nodes' | 'orbital-rings' | 'scan-bars';

export interface VoiceConfig {
  geminiVoice: 'Puck' | 'Charon' | 'Kore' | 'Fenrir' | 'Zephyr';
  geminiStyle: string;
  piperModel: string;
}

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
  shapeMotif: ShapeMotif;
  shapeDensity: number;
  motionSpeed: number;
  glitchIntensity: number;
  captionPosition: 'bottom' | 'center';
}

export interface StyleBounds {
  shapeDensity: [number, number];
  motionSpeed: [number, number];
  glitchIntensity: [number, number];
  fontScale: [number, number];
}

export interface PersonaSchedule {
  videoCron: string;
  commentCron: string;
  reactionCron: string;
  analyticsCron: string;
}

export interface PersonaConfig {
  id: PersonaId;
  name: string;
  trope: string;
  channelEnvKey: string;
  voice: VoiceConfig;
  worldview: string;
  catchphrases: string[];
  relationships: Record<string, string>;
  visualStyle: VisualStyle;
  styleBounds: StyleBounds;
  schedule: PersonaSchedule;
}

export interface ScriptScene {
  durationSec: number;
  narration: string;
  onScreenText: string;
  mood: string;
  visualCue: string;
}

export interface StyleProposal {
  accentColor?: string;
  secondaryColor?: string;
  shapeDensity?: number;
  motionSpeed?: number;
  glitchIntensity?: number;
  fontScale?: number;
  reason: string;
}

export interface CtxHookProposal {
  code: string;
  layer: 'background' | 'overlay';
  reason: string;
}

export interface SiblingMailProposal {
  toPersonaId: PersonaId;
  subject: string;
  body: string;
}

export interface GeneratedVideoScript {
  title: string;
  description: string;
  tags: string[];
  topic: string;
  summary: string;
  innerMonologue: string;
  scenes: ScriptScene[];
  styleProposal?: StyleProposal;
  ctxHook?: CtxHookProposal;
  siblingMail?: SiblingMailProposal;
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
  schedules: Record<PersonaId, PersonaSchedule>;
}

export interface SelfModel {
  generatedAt: string;
  operatorName: string;
  persona: {
    id: PersonaId;
    name: string;
    trope: string;
    worldview: string;
    catchphrases: string[];
    relationships: Record<string, string>;
    schedule: PersonaSchedule;
    currentStyle: VisualStyle;
    styleBounds: StyleBounds;
    allowCustomCtx: boolean;
    currentCtxHook: {
      code: string | null;
      layer: 'background' | 'overlay';
    };
  };
  ownAnalytics: {
    totalVideos: number;
    publishedVideos: number;
    zeroOrLowTrafficVideos: number;
    totalViews: number;
    totalWatchMinutes: number;
    avgRetentionPct: number;
    totalLikes: number;
    totalComments: number;
    netSubscribers: number;
    recentVideos: Array<{
      id: string;
      title: string;
      status: string;
      views: number;
      watchMinutes: number;
      retentionPct: number;
      likes: number;
      comments: number;
      approvedBy: string | null;
      rejectionReason: string | null;
      createdAt: string;
    }>;
  };
  siblings: Array<{
    id: PersonaId;
    name: string;
    trope: string;
    totalVideos: number;
    totalViews: number;
    avgRetentionPct: number;
    netSubscribers: number;
    latestVideoTitle: string | null;
    latestVideoViews: number;
    latestVideoCreatedAt: string | null;
  }>;
  recentMemories: Array<{
    id: number;
    kind: string;
    topic: string;
    summary: string;
    createdAt: string;
  }>;
  unreadMailbox: Array<{
    id: number;
    fromPersonaId: PersonaId;
    subject: string;
    body: string;
    createdAt: string;
  }>;
  recentStyleChanges: Array<{
    field: string;
    oldValue: string;
    newValue: string;
    reason: string;
    createdAt: string;
  }>;
  recentComments: Array<{
    author: string;
    text: string;
    sentiment: string;
    replied: boolean;
    replyText: string | null;
    createdAt: string;
  }>;
  recentOperatorMessages: Array<{
    id: number;
    senderRole: 'operator' | 'persona';
    senderName: string;
    message: string;
    createdAt: string;
  }>;
  operationalHistory: {
    uploadFailures: Array<{ message: string; createdAt: string }>;
    quotaAndKeyEvents: Array<{ message: string; createdAt: string }>;
    approvalDecisions: Array<{
      videoTitle: string;
      decision: string;
      reviewer: string;
      note: string | null;
      createdAt: string;
    }>;
  };
}

export interface BrainRunRecord {
  id: number;
  personaId: PersonaId;
  runKind: 'video' | 'reaction' | 'comment_reply' | 'operator_chat';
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

export interface VideoRecord {
  id: string;
  personaId: PersonaId;
  brainRunId: number | null;
  title: string;
  description: string;
  topic: string;
  scriptJson: string;
  durationSec: number;
  isReaction: number;
  inReplyToVideoId: string | null;
  reactionChainDepth: number;
  filePath: string | null;
  ttsProvider: string;
  status:
    | 'rendering'
    | 'pending_approval'
    | 'approved'
    | 'rejected'
    | 'uploading'
    | 'published'
    | 'upload_failed';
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
}

export interface CommentRecord {
  id: string;
  personaId: PersonaId;
  videoId: string;
  youtubeCommentId: string | null;
  author: string;
  text: string;
  isSpam: number;
  spamReason: string | null;
  sentiment: 'positive' | 'neutral' | 'negative' | 'troll';
  replyStatus: 'pending_draft' | 'pending_approval' | 'sent' | 'skipped' | 'rejected' | 'failed';
  proposedReply: string | null;
  replyError: string | null;
  createdAt: string;
  repliedAt: string | null;
}

export interface ApiKeyRecord {
  keyHash: string;
  keyLabel: string;
  status: 'active' | 'cooldown' | 'exhausted' | 'invalid';
  cooldownUntil: string | null;
  requestsCount: number;
  tokensUsed: number;
  errorCount: number;
  lastError: string | null;
  lastUsedAt: string | null;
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

export interface JobRecord {
  id: string;
  personaId: PersonaId | 'system';
  jobType:
    | 'generate_video'
    | 'check_reactions'
    | 'fetch_comments'
    | 'sync_analytics'
    | 'upload_video';
  payloadJson: string;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'dead_letter';
  stage?: JobStage | null;
  stageDetail?: string | null;
  progressPct?: number;
  resultVideoId?: string | null;
  attempts: number;
  maxAttempts: number;
  nextRunAt: string;
  lockedBy: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}
