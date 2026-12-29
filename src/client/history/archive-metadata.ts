import { breezeVoiceLabel, fishVoiceLabel, normalizeVoiceRate, selectionKey, TTS_VOICE_DESIGN_PRESETS, usesCloudVoiceRate } from '../shared.js'
import type { TtsSelection } from '../../types/providers.js'
import { externalEngine } from '../engine-state.js'

export interface ArchiveMetadata {
  configFingerprint?: string
  configLabel?: string | (() => Promise<string>)
  engine?: string
}

function formatRate(rate: number): string {
  return `${normalizeVoiceRate(rate).toFixed(1)}×`
}

export function buildArchiveMetadata(selection: TtsSelection | undefined, voiceRate = 1): ArchiveMetadata {
  const rate = normalizeVoiceRate(voiceRate)
  const ext = externalEngine()
  if (ext) {
    const selectedModel = ext.models?.find(item => item.id === ext.selection?.model)
    const voiceLabel = selectedModel?.voices.find(item => item.id === ext.selection?.voice)?.name
      ?? ext.voiceName
      ?? ext.selection?.voice
      ?? ext.name
    return {
      engine: ext.provider,
      configFingerprint: JSON.stringify({ provider: ext.provider, configurationId: ext.configurationId ?? '', selection: ext.selection ?? null }),
      configLabel: `${ext.name} · ${voiceLabel} · ${formatRate(rate)}`,
    }
  }
  if (!selection) return {}

  const cloudRate = usesCloudVoiceRate(selection.provider)
  const effectiveRate = selection.provider !== 'xiaomi' && selection.voiceRate !== undefined ? normalizeVoiceRate(selection.voiceRate) : rate
  const fingerprint = JSON.stringify({
    selection: selectionKey(selection),
    ...(cloudRate ? { voiceRate: effectiveRate } : {}),
  })
  const engine = `${selection.provider}:${selection.model}`

  if (selection.provider === 'doubao') {
    const { model, voice } = selection
    const suffix = ' · ' + formatRate(effectiveRate)
    return {
      engine,
      configFingerprint: fingerprint,
      // Resolve display names on the archive write queue, never on the playback path.
      configLabel: model === 'seed-icl-2.0' ? '豆包复刻 · ' + (voice || '复刻音色') + suffix : async () => {
        const catalog = await import('../../doubao-voices.js').catch(() => null)
        const name = catalog?.doubaoVoicePresets(model).find(item => item.value === voice)?.name
        return '豆包 · ' + (name ?? voice) + suffix
      },
    }
  }
  if (selection.provider === 'fish') {
    const voiceName = selection.voice.trim() ? fishVoiceLabel(selection.voice) : '默认声线'
    return {
      engine,
      configFingerprint: fingerprint,
      configLabel: `Fish Audio · ${voiceName} · ${formatRate(effectiveRate)}`,
    }
  }
  if (selection.provider === 'breeze') {
    return {
      engine,
      configFingerprint: fingerprint,
      configLabel: `Breeze · ${breezeVoiceLabel(selection.voice)} · ${formatRate(effectiveRate)}`,
    }
  }
  if (selection.model === 'mimo-v2.5-tts-voicedesign') {
    const preset = TTS_VOICE_DESIGN_PRESETS.find(item => item.prompt === selection.voiceDesignPrompt)
    return {
      engine,
      configFingerprint: fingerprint,
      configLabel: `小米音色设计 · ${preset?.label ?? '自定义'} · ${formatRate(rate)}`,
    }
  }
  return {
    engine,
    configFingerprint: fingerprint,
    configLabel: `小米 MiMo · ${selection.voice} · ${formatRate(rate)}`,
  }
}
