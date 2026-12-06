import type { StyleBounds, StyleProposal, VisualStyle } from '../types';

export interface StyleChangeDiff {
  field: string;
  oldValue: string;
  newValue: string;
  reason: string;
}

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function gradualStep(current: number, target: number, min: number, max: number, maxFraction = 0.25): number {
  const clampedTarget = clamp(target, min, max);
  const maxStep = (max - min) * maxFraction;
  const delta = clampedTarget - current;
  if (Math.abs(delta) <= maxStep) {
    return Number(clampedTarget.toFixed(3));
  }
  return Number((current + Math.sign(delta) * maxStep).toFixed(3));
}

export function applyStyleProposal(
  current: VisualStyle,
  bounds: StyleBounds,
  proposal?: StyleProposal
): { nextStyle: VisualStyle; changes: StyleChangeDiff[] } {
  if (!proposal) {
    return { nextStyle: { ...current }, changes: [] };
  }

  const next: VisualStyle = { ...current };
  const changes: StyleChangeDiff[] = [];
  const reason = (proposal.reason || 'Gradual autonomous style evolution').slice(0, 240);

  if (proposal.accentColor && HEX_COLOR_RE.test(proposal.accentColor) && proposal.accentColor !== current.accentColor) {
    changes.push({
      field: 'accentColor',
      oldValue: current.accentColor,
      newValue: proposal.accentColor,
      reason,
    });
    next.accentColor = proposal.accentColor;
  }

  if (
    proposal.secondaryColor &&
    HEX_COLOR_RE.test(proposal.secondaryColor) &&
    proposal.secondaryColor !== current.secondaryColor
  ) {
    changes.push({
      field: 'secondaryColor',
      oldValue: current.secondaryColor,
      newValue: proposal.secondaryColor,
      reason,
    });
    next.secondaryColor = proposal.secondaryColor;
  }

  if (typeof proposal.shapeDensity === 'number' && Number.isFinite(proposal.shapeDensity)) {
    const [min, max] = bounds.shapeDensity;
    const stepped = Math.round(gradualStep(current.shapeDensity, proposal.shapeDensity, min, max, 0.25));
    if (stepped !== current.shapeDensity) {
      changes.push({
        field: 'shapeDensity',
        oldValue: String(current.shapeDensity),
        newValue: String(stepped),
        reason,
      });
      next.shapeDensity = stepped;
    }
  }

  if (typeof proposal.motionSpeed === 'number' && Number.isFinite(proposal.motionSpeed)) {
    const [min, max] = bounds.motionSpeed;
    const stepped = gradualStep(current.motionSpeed, proposal.motionSpeed, min, max, 0.25);
    if (stepped !== current.motionSpeed) {
      changes.push({
        field: 'motionSpeed',
        oldValue: String(current.motionSpeed),
        newValue: String(stepped),
        reason,
      });
      next.motionSpeed = stepped;
    }
  }

  if (typeof proposal.glitchIntensity === 'number' && Number.isFinite(proposal.glitchIntensity)) {
    const [min, max] = bounds.glitchIntensity;
    const stepped = gradualStep(current.glitchIntensity, proposal.glitchIntensity, min, max, 0.25);
    if (stepped !== current.glitchIntensity) {
      changes.push({
        field: 'glitchIntensity',
        oldValue: String(current.glitchIntensity),
        newValue: String(stepped),
        reason,
      });
      next.glitchIntensity = stepped;
    }
  }

  if (typeof proposal.fontScale === 'number' && Number.isFinite(proposal.fontScale)) {
    const [min, max] = bounds.fontScale;
    const stepped = gradualStep(current.fontScale, proposal.fontScale, min, max, 0.25);
    if (stepped !== current.fontScale) {
      changes.push({
        field: 'fontScale',
        oldValue: String(current.fontScale),
        newValue: String(stepped),
        reason,
      });
      next.fontScale = stepped;
    }
  }

  return { nextStyle: next, changes };
}
