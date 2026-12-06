import type { Context } from '@deepseek-ai/cordis'
import { TTS_MOSS_PROBE_ROUTE, TTS_MOSS_SYNTH_ROUTE } from '../constants.js'
import { normalizeMossBaseURL } from '../moss.js'
import { prepareTtsText } from '../shared.js'
import type { ResolvedTtsSettings } from '../shared.js'
import { json } from './http.js'
import { probeMoss, synthesizeMoss } from './moss.js'
import { TtsProviderError } from './provider-error.js'
import { readJsonObject, registerSameOriginRoute } from './route-kit.js'
const PROBE_TIMEOUT_MS = 15_000
const PROBE_BODY_LIMIT = 16 * 1024
const SYNTH_BODY_LIMIT = 128 * 1024
const DRAFT_PROBE_TTL_MS = 5 * 60 * 1000
const MAX_DRAFT_PROBES = 16
const isLoopbackHost = (hostname: string): boolean => {
  const host = hostname.replace(/^\[|\]$/gu, '').toLowerCase(); return host === 'localhost' || host === '::1' || host === '0:0:0:0:0:0:0:1' || /^127\.(?:\d{1,3}\.){2}\d{1,3}$/u.test(host)
}
function mossEndpoint(raw: string): string {
  try { return normalizeMossBaseURL(raw) } catch { throw new TtsProviderError('moss-invalid-url', 'Enter a valid http:// or https:// MOSS service URL.', 400) }
}
const readString = (record: Record<string, unknown>, key: string): string | undefined => typeof record[key] === 'string' ? record[key] : undefined
export function registerMossRoutes(ctx: Context, current: () => ResolvedTtsSettings): void {
  const draftProbes = new Map<string, { expiresAt: number; voices: Set<string> }>()
  registerSameOriginRoute(ctx, {
    path: TTS_MOSS_PROBE_ROUTE, methods: ['POST'], write: true, requireJson: true, originFirst: false, jsonErrorCode: 'unsupported-media-type', abortable: true, description: 'xiaomi-mimo-tts: MOSS probe route', fallbackError: 'moss-request-failed', includeMessage: true,
    async handler(req, res, controller) {
      const timer = setTimeout(() => controller.abort(new TtsProviderError('moss-timeout', 'The MOSS service timed out.', 504)), PROBE_TIMEOUT_MS)
      try {
        const body = await readJsonObject(req, { limit: PROBE_BODY_LIMIT, largeMessage: 'MOSS request body is too large.', invalidMessage: 'Expected a JSON object.' })
        const saved = current().mossBaseURL; const target = mossEndpoint(readString(body, 'baseURL')?.trim() || saved); const loopback = isLoopbackHost(new URL(target).hostname)
        if (!loopback && target !== mossEndpoint(saved)) { throw new TtsProviderError('moss-invalid-url', 'Save the remote MOSS address before probing.', 400) }
        const result = await probeMoss(target, controller.signal); if (res.destroyed || res.writableEnded) return
        if (loopback && result.voices.length > 0) {
          draftProbes.delete(target); if (draftProbes.size >= MAX_DRAFT_PROBES) draftProbes.delete(draftProbes.keys().next().value!)
          draftProbes.set(target, { expiresAt: Date.now() + DRAFT_PROBE_TTL_MS, voices: new Set(result.voices.map(voice => voice.id)) })
        }
        json(res, 200, { ok: true, ...result })
      } finally { clearTimeout(timer) }
    },
  })
  registerSameOriginRoute(ctx, {
    path: TTS_MOSS_SYNTH_ROUTE, methods: ['POST'], write: true, requireJson: true, originFirst: false, jsonErrorCode: 'unsupported-media-type', abortable: true, description: 'xiaomi-mimo-tts: MOSS synthesis route', fallbackError: 'moss-request-failed', includeMessage: true,
    async handler(req, res, controller) {
      const settings = current(); const timer = setTimeout(() => controller.abort(new TtsProviderError('moss-timeout', 'The MOSS service timed out.', 504)), settings.requestTimeoutMs)
      try {
        const body = await readJsonObject(req, { limit: SYNTH_BODY_LIMIT, largeMessage: 'MOSS request body is too large.', invalidMessage: 'Expected a JSON object.' })
        const savedTarget = mossEndpoint(settings.mossBaseURL); const rawTarget = readString(body, 'baseURL')?.trim(); const target = rawTarget ? mossEndpoint(rawTarget) : savedTarget
        const voice = (readString(body, 'voice')?.trim() || settings.mossVoice).trim(); if (!voice) throw new TtsProviderError('moss-voice-required', 'Select a MOSS voice first.', 400)
        const isDraft = target !== savedTarget
        if (isDraft) {
          const entry = draftProbes.get(target)
          if (!isLoopbackHost(new URL(target).hostname) || !entry || Date.now() > entry.expiresAt || !entry.voices.has(voice)) {
            throw new TtsProviderError('moss-invalid-url', 'Probe or save the MOSS address before synthesizing.', 400)
          }
        }
        const spoken = prepareTtsText(readString(body, 'text') ?? ''); if (!spoken) throw new TtsProviderError('text-required', 'Enter text to synthesize.', 400)
        const wav = await synthesizeMoss(target, voice, spoken, controller.signal, { maxAudioBytes: settings.maxWavAudioBytes }); if (res.destroyed || res.writableEnded) return
        res.statusCode = 200; res.setHeader('content-type', 'audio/wav'); res.setHeader('content-length', wav.byteLength); res.setHeader('cache-control', 'no-store'); res.end(wav)
      } finally { clearTimeout(timer) }
    },
  })
}
