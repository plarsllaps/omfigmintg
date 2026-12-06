import test from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas } from '@napi-rs/canvas';
import { compileCtxHook, validateCtxCode } from './ctxSandbox';

test('validateCtxCode accepts valid Canvas 2D drawing script and blocks unsafe tokens', () => {
  const ok = validateCtxCode(`
    ctx.strokeStyle = state.style.accentColor;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(state.width / 2, state.height / 2, 40, 0, Math.PI * 2);
    ctx.stroke();
  `);
  assert.equal(ok.valid, true);

  for (const dangerous of [
    'process.exit(1);',
    'const fs = require("fs");',
    'eval("1+1");',
    'ctx.constructor.constructor("return process")()',
    'Object.__proto__.polluted = true;',
    'fetch("https://example.com");',
  ]) {
    const res = validateCtxCode(dangerous);
    assert.equal(res.valid, false, `Expected forbidden code to be rejected: ${dangerous}`);
  }
});

test('compileCtxHook executes against real Canvas 2D context and enforces timeout on infinite loops', () => {
  const canvas = createCanvas(160, 90);
  const ctx = canvas.getContext('2d');
  const runner = compileCtxHook(`
    ctx.fillStyle = '#00ff88';
    ctx.fillRect(10, 10, 40, 40);
  `);

  runner(ctx, {
    width: 160,
    height: 90,
    t: 1.5,
    frame: 15,
    totalFrames: 100,
    sceneIndex: 0,
    sceneProgress: 0.5,
    mood: 'analytic',
    style: {
      width: 1280,
      height: 720,
      fps: 10,
      backgroundColor: '#000000',
      primaryColor: '#ffffff',
      accentColor: '#00ff88',
      secondaryColor: '#334455',
      textColor: '#ffffff',
      fontFamily: 'sans-serif',
      fontScale: 1,
      shapeMotif: 'orbital-rings',
      shapeDensity: 8,
      motionSpeed: 1,
      glitchIntensity: 0.1,
      captionPosition: 'bottom',
    },
  });

  const pixel = ctx.getImageData(20, 20, 1, 1).data;
  assert.equal(pixel[0], 0);
  assert.equal(pixel[1], 255);
  assert.equal(pixel[2], 136);

  const loopingRunner = compileCtxHook('while (true) {}');
  assert.throws(() => {
    loopingRunner(ctx, {
      width: 160,
      height: 90,
      t: 0,
      frame: 0,
      totalFrames: 10,
      sceneIndex: 0,
      sceneProgress: 0,
      mood: 'calm',
      style: {
        width: 1280,
        height: 720,
        fps: 10,
        backgroundColor: '#000000',
        primaryColor: '#ffffff',
        accentColor: '#00ff88',
        secondaryColor: '#334455',
        textColor: '#ffffff',
        fontFamily: 'sans-serif',
        fontScale: 1,
        shapeMotif: 'orbital-rings',
        shapeDensity: 8,
        motionSpeed: 1,
        glitchIntensity: 0.1,
        captionPosition: 'bottom',
      },
    });
  }, /timed out/i);
});
