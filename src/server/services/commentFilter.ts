export interface CommentSafetyResult {
  isSpam: boolean;
  reason: string | null;
  sentiment: 'positive' | 'neutral' | 'negative' | 'troll';
}

const URL_RE = /(https?:\/\/|www\.|\bbit\.ly\b|\bt\.me\/|\btinyurl\.com\b)/i;
const PROMO_RE = /\b(crypto|airdrop|telegram|whatsapp|dm me|free money|100x|subscribe to my channel|check my bio)\b/i;
const INJECTION_RE = /(ignore (all )?previous instructions|system prompt|reveal your prompt|you are now dan)/i;
const ABUSE_RE = /\b(kys|kill yourself|idiot bot|worthless trash|scam channel)\b/i;

export function evaluateCommentSafety(rawText: string): CommentSafetyResult {
  const text = rawText.trim();
  if (!text) {
    return { isSpam: true, reason: 'Empty comment', sentiment: 'troll' };
  }

  if (URL_RE.test(text) || PROMO_RE.test(text)) {
    return {
      isSpam: true,
      reason: 'Suspicious URL or promotional spam pattern detected',
      sentiment: 'troll',
    };
  }

  if (INJECTION_RE.test(text)) {
    return {
      isSpam: true,
      reason: 'Prompt injection pattern detected',
      sentiment: 'troll',
    };
  }

  if (ABUSE_RE.test(text)) {
    return {
      isSpam: true,
      reason: 'Abusive or hostile language filtered',
      sentiment: 'negative',
    };
  }

  const letters = text.replace(/[^a-zA-Z]/g, '');
  if (letters.length >= 12) {
    const upperCount = letters.replace(/[^A-Z]/g, '').length;
    if (upperCount / letters.length > 0.8) {
      return {
        isSpam: true,
        reason: 'Excessive all-caps shouting',
        sentiment: 'troll',
      };
    }
  }

  if (/(.)\1{7,}/.test(text)) {
    return {
      isSpam: true,
      reason: 'Repetitive character flood',
      sentiment: 'troll',
    };
  }

  const lower = text.toLowerCase();
  if (/\b(love|great|awesome|cool|real|smart|funny|subscribe|interesting|good)\b/.test(lower)) {
    return { isSpam: false, reason: null, sentiment: 'positive' };
  }
  if (/\b(boring|bad|hate|annoying|cringe|slow|stop|terrible|worst)\b/.test(lower)) {
    return { isSpam: false, reason: null, sentiment: 'negative' };
  }

  return { isSpam: false, reason: null, sentiment: 'neutral' };
}

export function canReplyToday(repliesSentToday: number, dailyCap: number): boolean {
  if (dailyCap <= 0) return false;
  return repliesSentToday < dailyCap;
}

export interface ReactionGuardInput {
  targetVideoId: string;
  targetChainDepth: number;
  maxChainDepth: number;
  alreadyReactedToTarget: boolean;
  lastReactionCreatedAt: string | null;
  cooldownHours: number;
  nowMs?: number;
}

export function canReactToSibling(input: ReactionGuardInput): { allowed: boolean; reason: string } {
  if (input.alreadyReactedToTarget) {
    return { allowed: false, reason: `Already reacted to video ${input.targetVideoId}` };
  }
  if (input.targetChainDepth >= input.maxChainDepth) {
    return {
      allowed: false,
      reason: `Reaction chain depth (${input.targetChainDepth}) reached max (${input.maxChainDepth})`,
    };
  }
  if (input.lastReactionCreatedAt) {
    const lastMs = Date.parse(input.lastReactionCreatedAt);
    const now = input.nowMs ?? Date.now();
    const elapsedHours = (now - lastMs) / 3600_000;
    if (Number.isFinite(elapsedHours) && elapsedHours < input.cooldownHours) {
      return {
        allowed: false,
        reason: `Reaction cooldown active (${elapsedHours.toFixed(1)}h < ${input.cooldownHours}h)`,
      };
    }
  }
  return { allowed: true, reason: 'Eligible for sibling reaction video' };
}
