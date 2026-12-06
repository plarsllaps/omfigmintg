import test from 'node:test';
import assert from 'node:assert/strict';
import { applyStyleProposal } from './styleBounds';
import type { StyleBounds, VisualStyle } from '../types';

const BASE_STYLE: VisualStyle = {
  width: 1280,
  height: 720,
  fps: 24,
  backgroundColor: '#0B1020',
  primaryColor: '#E2E8F0',
  accentColor: '#6366F1',
  secondaryColor: '#38BDF8',
  textColor: '#F8FAFC',
  fontFamily: 'sans-serif',
  fontScale: 1.0,
  shapeMotif: 'grid-nodes',
  shapeDensity: 18,
  motionSpeed: 1.0,
  glitchIntensity: 0.1,
  captionPosition: 'bottom',
};

const BOUNDS: StyleBounds = {
  shapeDensity: [6, 36],
  motionSpeed: [0.5, 2.0],
  glitchIntensity: [0.0, 0.45],
  fontScale: [0.85, 1.25],
};

test('clamps and applies gradual step changes within allowed style bounds', () => {
  const { nextStyle, changes } = applyStyleProposal(BASE_STYLE, BOUNDS, {
    shapeDensity: 999, // far above max 36; max step = 25% of (36-6) = 7.5 -> 26
    motionSpeed: 0.1, // below min 0.5; max step = 25% of 1.5 = 0.375 -> 0.625
    glitchIntensity: 0.18, // within one step of 0.1 -> 0.18
    accentColor: '#4F46E5',
    reason: 'Increase visual urgency',
  });

  assert.equal(nextStyle.shapeDensity, 26);
  assert.equal(nextStyle.motionSpeed, 0.625);
  assert.equal(nextStyle.glitchIntensity, 0.18);
  assert.equal(nextStyle.accentColor, '#4F46E5');
  assert.equal(changes.length, 4);
});

test('ignores malformed hex colors and no-op proposals', () => {
  const { nextStyle, changes } = applyStyleProposal(BASE_STYLE, BOUNDS, {
    accentColor: 'not-a-hex',
    secondaryColor: '#38BDF8', // unchanged
    reason: 'No-op check',
  });

  assert.equal(nextStyle.accentColor, '#6366F1');
  assert.equal(changes.length, 0);
});
