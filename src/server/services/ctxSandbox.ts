import vm from 'node:vm';
import type { SKRSContext2D } from '@napi-rs/canvas';
import type { VisualStyle } from '../types';

export interface CtxFrameState {
  width: number;
  height: number;
  t: number;
  frame: number;
  totalFrames: number;
  sceneIndex: number;
  sceneProgress: number;
  mood: string;
  style: VisualStyle;
}

const FORBIDDEN_PATTERN = /\b(process|require|import|global|globalThis|Function|eval|Buffer|fetch|__proto__|constructor|prototype)\b/;
const MAX_CODE_LENGTH = 4096;

const ALLOWED_CTX_PROPS = new Set([
  'fillStyle',
  'strokeStyle',
  'lineWidth',
  'lineCap',
  'lineJoin',
  'miterLimit',
  'globalAlpha',
  'globalCompositeOperation',
  'shadowBlur',
  'shadowColor',
  'shadowOffsetX',
  'shadowOffsetY',
  'font',
  'textAlign',
  'textBaseline',
  'filter',
]);

const ALLOWED_CTX_METHODS = new Set([
  'save',
  'restore',
  'beginPath',
  'closePath',
  'moveTo',
  'lineTo',
  'arc',
  'arcTo',
  'ellipse',
  'rect',
  'roundRect',
  'fillRect',
  'strokeRect',
  'clearRect',
  'quadraticCurveTo',
  'bezierCurveTo',
  'fill',
  'stroke',
  'clip',
  'translate',
  'rotate',
  'scale',
  'setTransform',
  'resetTransform',
  'setLineDash',
  'fillText',
  'strokeText',
  'createLinearGradient',
  'createRadialGradient',
]);

export function validateCtxCode(code: string): { valid: boolean; reason?: string } {
  const trimmed = code.trim();
  if (!trimmed) {
    return { valid: false, reason: 'Empty ctx code' };
  }
  if (trimmed.length > MAX_CODE_LENGTH) {
    return { valid: false, reason: `ctx code exceeds ${MAX_CODE_LENGTH} character limit` };
  }
  const match = FORBIDDEN_PATTERN.exec(trimmed);
  if (match) {
    return { valid: false, reason: `Forbidden identifier "${match[1]}" in ctx code` };
  }
  try {
    new vm.Script(`(function(ctx, state) {\n${trimmed}\n})`);
    return { valid: true };
  } catch (err) {
    return { valid: false, reason: err instanceof Error ? err.message : 'Syntax error in ctx code' };
  }
}

export function createSafeCtxProxy(ctx: SKRSContext2D): Record<string, unknown> {
  const target: Record<string, unknown> = {};
  for (const method of ALLOWED_CTX_METHODS) {
    const fn = (ctx as unknown as Record<string, unknown>)[method];
    if (typeof fn === 'function') {
      target[method] = (...args: unknown[]) => (fn as (...a: unknown[]) => unknown).apply(ctx, args);
    }
  }
  for (const prop of ALLOWED_CTX_PROPS) {
    Object.defineProperty(target, prop, {
      enumerable: true,
      get() {
        return (ctx as unknown as Record<string, unknown>)[prop];
      },
      set(val: unknown) {
        (ctx as unknown as Record<string, unknown>)[prop] = val;
      },
    });
  }
  return Object.freeze(target);
}

export type CompiledCtxRunner = (ctx: SKRSContext2D, state: CtxFrameState) => void;

export function compileCtxHook(code: string): CompiledCtxRunner {
  const check = validateCtxCode(code);
  if (!check.valid) {
    throw new Error(check.reason || 'Invalid ctx code');
  }

  const script = new vm.Script(`__runHook(__ctx, __state);`);
  const wrapperScript = new vm.Script(`(function(ctx, state) { "use strict";\n${code}\n})`);

  const sandbox = vm.createContext({
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object: Object.freeze({ keys: Object.keys, values: Object.values, entries: Object.entries }),
    __ctx: null as unknown,
    __state: null as unknown,
    __runHook: null as unknown,
  });

  sandbox.__runHook = wrapperScript.runInContext(sandbox, { timeout: 50 });

  return (ctx: SKRSContext2D, state: CtxFrameState) => {
    const safeCtx = createSafeCtxProxy(ctx);
    const frozenState = Object.freeze({
      width: state.width,
      height: state.height,
      t: state.t,
      frame: state.frame,
      totalFrames: state.totalFrames,
      sceneIndex: state.sceneIndex,
      sceneProgress: state.sceneProgress,
      mood: state.mood,
      style: Object.freeze({ ...state.style }),
    });
    sandbox.__ctx = safeCtx;
    sandbox.__state = frozenState;
    script.runInContext(sandbox, { timeout: 25 });
  };
}
