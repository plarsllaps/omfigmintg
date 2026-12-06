import fs from 'node:fs';
import path from 'node:path';
import { load as parseYaml } from 'js-yaml';
import type { PersonaConfig, PersonaId, VisualStyle } from '../types';

const PERSONAS_DIR = path.resolve(process.cwd(), 'personas');
const VALID_IDS: PersonaId[] = ['charlotte', 'james', 'milo'];

let cachedConfigs: Map<PersonaId, PersonaConfig> | null = null;

function assertVisualStyle(raw: Record<string, unknown>, id: string): VisualStyle {
  const width = Number(raw.width ?? 1280);
  const height = Number(raw.height ?? 720);
  const fps = Number(raw.fps ?? 24);
  if (!Number.isFinite(width) || width < 320 || width > 3840) {
    throw new Error(`Invalid width in persona ${id}`);
  }
  if (!Number.isFinite(height) || height < 320 || height > 3840) {
    throw new Error(`Invalid height in persona ${id}`);
  }
  const motif = String(raw.shapeMotif ?? 'grid-nodes');
  if (motif !== 'grid-nodes' && motif !== 'orbital-rings' && motif !== 'scan-bars') {
    throw new Error(`Invalid shapeMotif "${motif}" in persona ${id}`);
  }

  return {
    width,
    height,
    fps: Math.max(12, Math.min(30, fps)),
    backgroundColor: String(raw.backgroundColor ?? '#0B1020'),
    primaryColor: String(raw.primaryColor ?? '#E2E8F0'),
    accentColor: String(raw.accentColor ?? '#6366F1'),
    secondaryColor: String(raw.secondaryColor ?? '#38BDF8'),
    textColor: String(raw.textColor ?? '#F8FAFC'),
    fontFamily: String(raw.fontFamily ?? 'sans-serif'),
    fontScale: Number(raw.fontScale ?? 1.0),
    shapeMotif: motif,
    shapeDensity: Number(raw.shapeDensity ?? 16),
    motionSpeed: Number(raw.motionSpeed ?? 1.0),
    glitchIntensity: Number(raw.glitchIntensity ?? 0.1),
    captionPosition: raw.captionPosition === 'center' ? 'center' : 'bottom',
  };
}

export function loadPersonaConfigs(forceReload = false): Map<PersonaId, PersonaConfig> {
  if (cachedConfigs && !forceReload) {
    return cachedConfigs;
  }

  const configs = new Map<PersonaId, PersonaConfig>();
  if (!fs.existsSync(PERSONAS_DIR)) {
    throw new Error(`Personas directory not found at ${PERSONAS_DIR}`);
  }

  const files = fs.readdirSync(PERSONAS_DIR).filter((f) => f.endsWith('.yaml') || f.endsWith('.yml'));
  for (const file of files) {
    const fullPath = path.join(PERSONAS_DIR, file);
    const rawText = fs.readFileSync(fullPath, 'utf8');
    const parsed = parseYaml(rawText) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') {
      throw new Error(`Invalid YAML object in ${file}`);
    }

    const id = String(parsed.id) as PersonaId;
    if (!VALID_IDS.includes(id)) {
      throw new Error(`Unknown persona id "${id}" in ${file}`);
    }

    const voiceRaw = (parsed.voice ?? {}) as Record<string, unknown>;
    const boundsRaw = (parsed.styleBounds ?? {}) as Record<string, [number, number]>;
    const schedRaw = (parsed.schedule ?? {}) as Record<string, unknown>;

    const config: PersonaConfig = {
      id,
      name: String(parsed.name),
      trope: String(parsed.trope),
      channelEnvKey: String(parsed.channelEnvKey ?? ''),
      voice: {
        geminiVoice: (String(voiceRaw.geminiVoice ?? 'Kore') as PersonaConfig['voice']['geminiVoice']),
        geminiStyle: String(voiceRaw.geminiStyle ?? 'Clear and expressive'),
        piperModel: String(voiceRaw.piperModel ?? 'en_US-lessac-medium.onnx'),
      },
      worldview: String(parsed.worldview ?? '').trim(),
      catchphrases: Array.isArray(parsed.catchphrases) ? parsed.catchphrases.map(String) : [],
      relationships:
        parsed.relationships && typeof parsed.relationships === 'object'
          ? Object.fromEntries(
              Object.entries(parsed.relationships as Record<string, unknown>).map(([k, v]) => [k, String(v)])
            )
          : {},
      visualStyle: assertVisualStyle((parsed.visualStyle ?? {}) as Record<string, unknown>, id),
      styleBounds: {
        shapeDensity: boundsRaw.shapeDensity ?? [4, 48],
        motionSpeed: boundsRaw.motionSpeed ?? [0.4, 2.8],
        glitchIntensity: boundsRaw.glitchIntensity ?? [0.0, 0.65],
        fontScale: boundsRaw.fontScale ?? [0.85, 1.35],
      },
      schedule: {
        videoCron: String(schedRaw.videoCron ?? '0 */8 * * *'),
        commentCron: String(schedRaw.commentCron ?? '*/30 * * * *'),
        reactionCron: String(schedRaw.reactionCron ?? '15 */4 * * *'),
        analyticsCron: String(schedRaw.analyticsCron ?? '0 */2 * * *'),
      },
    };

    configs.set(id, config);
  }

  for (const requiredId of VALID_IDS) {
    if (!configs.has(requiredId)) {
      throw new Error(`Missing required persona YAML for "${requiredId}"`);
    }
  }

  cachedConfigs = configs;
  return configs;
}

export function getPersonaConfig(id: PersonaId): PersonaConfig {
  const configs = loadPersonaConfigs();
  const found = configs.get(id);
  if (!found) {
    throw new Error(`Persona "${id}" not found`);
  }
  return found;
}
