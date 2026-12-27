import { randomUUID } from 'node:crypto'
import { getWavFileInfo } from 'silk-wasm'
import type { PreparedSpeechSynthesis, SpeechEngineState, SpeechSynthesisService } from '../host-api.js'
import { applyTtsPlaybackScope, appendTtsSmartTruncationOutro, countTtsSpeechCharacters, splitBreezeTtsSegments, splitTtsSegments, prepareExternalTtsText, prepareProviderTtsText } from '../shared.js'
import type { ResolvedTtsSettings } from '../shared.js'
import { splitProviderText } from '../text/split-provider-text.js'
export interface DshGoScope { backend?: string; sessionId?: string; turnId?: string; messageId?: string; callId?: string; message?: string }
export interface DshGoInvokeEvent { locale?: string; signal?: AbortSignal }
export interface DshGoMediaEvent { key?: string; locale?: string; signal: AbortSignal }
export interface DshGoCapabilityEvent { instance: string; event: string; reason?: string; seq: number; signal: AbortSignal }
export interface DshGoMicroData { text?: string; progress?: number | null }
export type DshGoEffect =
  | { type: 'audio'; op: 'play'; instance: string; src: `media:${string}`; key?: string }
  | { type: 'audio'; op: 'pause' | 'resume' | 'stop'; instance: string }
  | { type: 'voice'; op: 'start' | 'stop'; instance: string }
  | { type: 'overlay'; op: 'show' | 'hide'; instance: string; id: string }
export interface DshGoService {
  on(id: string, handler: (scope: DshGoScope, event: DshGoInvokeEvent) => unknown): () => void
  media(id: string, handler: (scope: DshGoScope, event: DshGoMediaEvent) => Promise<{ body: Uint8Array; contentType: string }>): () => void
  micro(id: string, definition: { data: (scope: DshGoScope, emit: (data: DshGoMicroData) => void) => () => void }): () => void
  onCapability(handler: (scope: DshGoScope, event: DshGoCapabilityEvent) => void): () => void
}
declare module '@deepseek-ai/cordis' {
  interface Context { dshGo: DshGoService }
}
const READING_MEDIA_ID = 'speech'
const CAPTION_CHANNEL = 'caption'
const SUBTITLE_OVERLAY = 'subtitle'
const READING_TTL_MS = 10 * 60_000
const MAX_READINGS = 16
const MAX_MEDIA_BYTES = 16 * 1024 * 1024 - 4096
const MEDIA_BUDGET_MS = 22_000
const MAX_SPEECH_CHARACTERS = 3000
const CAPTION_TICK_MS = 400
const ESTIMATED_CHARACTERS_PER_SECOND = 4.2

// The bridge forwards the same scope to media, micro and capability callbacks,
// but only the invocation receives the message body.
function scopeKey(scope: DshGoScope): string {
  return JSON.stringify([scope.backend ?? 'dsh', scope.sessionId, scope.turnId, scope.messageId, scope.callId])
}
interface ReadingPlan {
  text: string
  prepared: PreparedSpeechSynthesis
  limit: number
  tags: string[]
  voiceRate: number
  showCaptions: boolean
}
interface Reading extends ReadingPlan {
  key: string
  controller: AbortController
  expiry: NodeJS.Timeout
  captions: Set<NodeJS.Timeout>
  durationMs?: number
  startedAt?: number
}
function stopCaptions(reading: Reading): void {
  reading.showCaptions = false
  for (const timer of reading.captions) clearInterval(timer)
  reading.captions.clear()
}
class ReadingStore {
  private readonly entries = new Map<string, Reading>()

  add(scope: DshGoScope, plan: ReadingPlan): Reading {
    const id = scopeKey(scope)
    this.delete(id)
    const reading: Reading = {
      ...plan, key: randomUUID().replaceAll('-', ''), controller: new AbortController(), captions: new Set(),
      expiry: setTimeout(() => this.delete(id), READING_TTL_MS).unref(),
    }
    this.entries.set(id, reading)
    const oldest = this.entries.keys().next().value
    if (this.entries.size > MAX_READINGS && oldest !== undefined) this.delete(oldest)
    return reading
  }
  get(scope: DshGoScope): Reading | undefined { return this.entries.get(scopeKey(scope)) }
  delete(id: string): void {
    const reading = this.entries.get(id)
    if (!reading) return
    this.entries.delete(id)
    clearTimeout(reading.expiry)
    stopCaptions(reading)
    reading.controller.abort()
  }
  dispose(): void { for (const id of this.entries.keys()) this.delete(id) }
}

interface CaptionChunk { text: string; end: number }
const captionGraphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
export function captionChunks(text: string): CaptionChunk[] {
  // Android and iOS render a single line. The protocol's 240 characters
  // are a transport limit, not a usable line length.
  const limit = /[\p{Ideographic}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(text) ? 18 : 34
  // An oversized grapheme must not break the caption feed or alter the spoken text.
  const line = Array.from(captionGraphemes.segment(text.replace(/\s+/gu, ' ')), ({ segment }) => segment.length > limit ? '…' : segment).join('')
  let end = 0
  return splitProviderText(line, limit).map(part => {
    const spoken = part.trim()
    end += [...spoken].length
    return { text: spoken, end }
  })
}
function chunkAt(chunks: readonly CaptionChunk[], progress: number): string {
  const total = chunks.at(-1)?.end ?? 1; const position = Math.min(total, Math.max(0, progress * total))
  return chunks.find(chunk => position <= chunk.end)?.text ?? chunks.at(-1)?.text ?? ''
}
export function nativeReadingText(value: string, settings: ResolvedTtsSettings, engine?: SpeechEngineState): string {
  const external = engine?.provider.startsWith('external:') ? engine : undefined
  const tags = external?.models?.find(model => model.id === external.selection?.model)?.audioTags?.map(tag => tag.value) ?? []; let externalText = value; let nextPlaceholder = 0xe100
  const placeholder = (): string => {
    let token: string; do { if (nextPlaceholder === 0xf900) nextPlaceholder = 0xf0000; token = String.fromCodePoint(nextPlaceholder++) } while (value.includes(token)); return token
  }
  const placeholders = settings.readScope === 'concise' && external ? [...tags].filter(Boolean).sort((a, b) => b.length - a.length).map(tag => ({ tag, token: placeholder() })) : []
  if (placeholders.length) {
    let masked = '', offset = 0
    while (offset < externalText.length) {
      const match = placeholders.find(({ tag }) => externalText.startsWith(tag, offset))
      if (match) { masked += match.token; offset += match.tag.length }
      else { const character = String.fromCodePoint(externalText.codePointAt(offset)!); masked += character; offset += character.length }
    }
    externalText = masked
  }
  const prepare = external
    ? (text: string) => prepareExternalTtsText(text, tags)
    : (text: string) => prepareProviderTtsText(text, settings, true)
  let scoped = applyTtsPlaybackScope(externalText, settings.readScope, undefined, prepare)
  for (const { tag, token } of placeholders) scoped = scoped.split(token).join(tag); if (external && placeholders.length) scoped = prepareExternalTtsText(scoped, tags)
  const text = scoped.trim(); if (countTtsSpeechCharacters(text) <= MAX_SPEECH_CHARACTERS) return text
  const segments = external ? synthesisChunks(text, external.provider, MAX_SPEECH_CHARACTERS, tags) : settings.provider === 'breeze' ? splitBreezeTtsSegments(text, undefined, true) : splitTtsSegments(text, undefined, undefined, value => value)
  let spoken = ''; for (const segment of segments) { if (countTtsSpeechCharacters(spoken + segment) > MAX_SPEECH_CHARACTERS) break; spoken += segment }
  if (spoken.trim().length === 0) spoken = [...text].slice(0, MAX_SPEECH_CHARACTERS).join(''); return appendTtsSmartTruncationOutro(text, spoken)
}
function synthesisChunks(text: string, provider: string, maximum: number, tags: readonly string[] = []): string[] {
  if (!Number.isSafeInteger(maximum) || maximum < 1) throw new Error('invalid-text-limit')
  if (provider.startsWith('external:')) return splitProviderText(text, maximum, tags)
  if (provider === 'breeze') return splitBreezeTtsSegments(text, maximum, true)
  return splitTtsSegments(text, undefined, undefined, value => value).flatMap(piece => splitProviderText(piece, maximum, true))
}
interface WavPcm { formatCode: number; channels: number; sampleRate: number; bytesPerSec: number; blockAlign: number; bitsPerSample: number; data: Buffer }
function readWavPcm(audio: Buffer): WavPcm {
  const info = getWavFileInfo(audio); if (info.fmt.formatCode !== 1 || info.fmt.bytesPerSec <= 0 || info.fmt.numberOfChannels <= 0) throw new Error('invalid-audio-format')
  const chunks = info.chunkInfo.filter(chunk => chunk.chunkId === 'data'); if (chunks.length === 0) throw new Error('invalid-audio-format')
  return {
    formatCode: info.fmt.formatCode, channels: info.fmt.numberOfChannels, sampleRate: info.fmt.sampleRate, bytesPerSec: info.fmt.bytesPerSec, blockAlign: info.fmt.bytesPerFrame,
    // silk-wasm reports offsets in the backing ArrayBuffer, including a pooled Buffer's byteOffset.
    bitsPerSample: info.fmt.bitsPerSample, data: Buffer.concat(chunks.map(chunk => {
      const start = chunk.dataOffset - audio.byteOffset
      return audio.subarray(start, start + chunk.dataLength)
    })),
  }
}
function wavHeader(pcm: WavPcm, dataBytes: number): Buffer {
  const header = Buffer.alloc(44); header.write('RIFF', 0, 'ascii'); header.writeUInt32LE(36 + dataBytes, 4); header.write('WAVE', 8, 'ascii'); header.write('fmt ', 12, 'ascii')
  header.writeUInt32LE(16, 16); header.writeUInt16LE(pcm.formatCode, 20); header.writeUInt16LE(pcm.channels, 22); header.writeUInt32LE(pcm.sampleRate, 24)
  header.writeUInt32LE(pcm.bytesPerSec, 28); header.writeUInt16LE(pcm.blockAlign, 32); header.writeUInt16LE(pcm.bitsPerSample, 34); header.write('data', 36, 'ascii')
  header.writeUInt32LE(dataBytes, 40); return header
}
export function combineWav(parts: readonly Buffer[]): { data: Buffer; durationMs: number } {
  if (parts.length === 0) throw new Error('invalid-audio-format'); const first = readWavPcm(parts[0])
  const samples = parts.map((part, index) => {
    const pcm = index === 0 ? first : readWavPcm(part)
    if (pcm.channels !== first.channels || pcm.sampleRate !== first.sampleRate || pcm.bitsPerSample !== first.bitsPerSample) { throw new Error('invalid-audio-format') } return pcm.data
  })
  const bytes = samples.reduce((total, data) => total + data.length, 0)
  return { data: Buffer.concat([wavHeader(first, bytes), ...samples]), durationMs: bytes / first.bytesPerSec * 1000 }
}
function localize(locale: string | undefined, zh: string, en: string): string { return (locale ?? '').toLowerCase().startsWith('en') ? en : zh }
export interface DshGoRegistration {
  dshGo: DshGoService
  getSpeech: () => SpeechSynthesisService | undefined
  current: () => ResolvedTtsSettings
}
export function registerDshGo({ dshGo, getSpeech, current }: DshGoRegistration): () => void {
  const readings = new ReadingStore()
  const disposeRead = dshGo.on('read', (scope, event) => {
    const speech = getSpeech()
    if (!speech) return { toast: localize(event.locale, '语音服务尚未就绪，请稍后重试', 'Voice service is not ready. Try again.') }
    const settings = current()
    const { provider, engine, providers, formats } = speech.capabilities()
    const active = engine ?? providers.find(item => item.id === provider)
    if (!active?.ready) return { toast: localize(event.locale, '请先在网页版配置语音服务', 'Set up a voice service on the web first') }
    const text = nativeReadingText(scope.message ?? '', settings, engine)
    if (countTtsSpeechCharacters(text) === 0) return { toast: localize(event.locale, '没有可朗读的文字', 'No text to read') }

    const format = formats.includes('wav') ? 'wav' : 'mp3'
    const limit = Math.min(settings.maxTextLength, active.maxTextLength)
    if (format === 'mp3' && text.length > limit) {
      return { toast: localize(event.locale, '当前音色不支持长音频，请选中较短的文字朗读', 'Select less text for this MP3 voice') }
    }
    // Bind the selection at tap time. Only the media callback may start synthesis.
    let prepared: PreparedSpeechSynthesis
    try {
      prepared = speech.prepareSynthesis({ provider, ...(engine && { engineRevision: engine.revision }), format })
    } catch {
      return { toast: localize(event.locale, '请在网页版检查音色和语音服务设置', 'Check voice settings on the web') }
    }
    const tags = engine?.models?.find(model => model.id === engine.selection?.model)?.audioTags?.map(tag => tag.value) ?? []
    const reading = readings.add(scope, { text, prepared, limit, tags, voiceRate: settings.voiceRate, showCaptions: settings.showReadingCaptions })
    const instance = `r${reading.key}`
    const effects: DshGoEffect[] = [{ type: 'audio', op: 'play', instance, src: `media:${READING_MEDIA_ID}`, key: reading.key }]
    if (reading.showCaptions) effects.push({ type: 'overlay', op: 'show', instance, id: SUBTITLE_OVERLAY })
    return effects
  })

  const disposeMedia = dshGo.media(READING_MEDIA_ID, async (scope, event) => {
    const reading = readings.get(scope)
    if (!reading || event.key !== reading.key) throw new Error('reading-not-found')
    const speech = getSpeech()
    if (!speech) throw new Error('speech-service-unavailable')
    const { provider, engineRevision, configFingerprint, format } = reading.prepared
    const signal = AbortSignal.any([event.signal, reading.controller.signal, AbortSignal.timeout(MEDIA_BUDGET_MS)])
    const request = { provider, engineRevision, expectedConfigFingerprint: configFingerprint, format, signal }
    signal.throwIfAborted()
    const chunks = format === 'mp3' ? [reading.text] : synthesisChunks(reading.text, provider, reading.limit, reading.tags)
    const parts: Buffer[] = []
    let bytes = 0
    for (const text of chunks) {
      const audio = await speech.synthesize({ ...request, text })
      signal.throwIfAborted()
      bytes += audio.data.length
      if (bytes > MAX_MEDIA_BYTES) throw new Error('audio-too-large')
      if (format === 'mp3') {
        if (audio.durationMs !== undefined) reading.durationMs = audio.durationMs
        reading.startedAt = Date.now()
        return { body: audio.data, contentType: 'audio/mpeg' }
      }
      parts.push(audio.data)
    }
    const combined = combineWav(parts)
    if (combined.data.length > MAX_MEDIA_BYTES) throw new Error('audio-too-large')
    reading.durationMs = combined.durationMs
    reading.startedAt = Date.now()
    return { body: combined.data, contentType: 'audio/wav' }
  })

  const disposeMicro = dshGo.micro(CAPTION_CHANNEL, {
    data: (scope, emit) => {
      const reading = readings.get(scope)
      if (!reading?.showCaptions) return () => {}
      const chunks = captionChunks(reading.text)
      const estimated = countTtsSpeechCharacters(reading.text) / (ESTIMATED_CHARACTERS_PER_SECOND * Math.max(0.5, reading.voiceRate)) * 1000
      const stop = () => { clearInterval(timer); reading.captions.delete(timer) }
      const update = () => {
        const duration = Math.max(800, reading.durationMs ?? estimated)
        const progress = reading.startedAt === undefined ? 0 : Math.min(1, Math.max(0, (Date.now() - reading.startedAt) / duration))
        emit({ text: chunkAt(chunks, progress), progress })
        if (progress >= 1) stop()
      }
      const timer = setInterval(() => { if (reading.startedAt !== undefined) update() }, CAPTION_TICK_MS).unref()
      reading.captions.add(timer)
      update()
      return stop
    },
  })
  const disposeCapability = dshGo.onCapability((scope, event) => {
    const reading = readings.get(scope)
    if (!reading || event.instance !== `r${reading.key}`) return
    if (event.event === 'overlay.closed') stopCaptions(reading)
    if (event.event === 'audio.ended' || event.event === 'audio.stopped' || event.event === 'audio.error') readings.delete(scopeKey(scope))
  })
  return () => { disposeCapability(); disposeMicro(); disposeMedia(); disposeRead(); readings.dispose() }
}
