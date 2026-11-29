import { recognitionError } from './asr-error.js'
import { pcmWave } from './audio.js'

const FISH_ASR_ENDPOINT = 'https://api.fish.audio/v1/asr'
const FISH_ASR_MODEL = 'transcribe-1-pro'
const MAX_RESPONSE_BYTES = 256 * 1024

export async function transcribeFish(
  apiKey: string,
  pcm: Buffer,
  timeoutMs: number,
  signal: AbortSignal,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  signal.throwIfAborted()
  const timeout = AbortSignal.timeout(timeoutMs)
  const requestSignal = AbortSignal.any([signal, timeout])
  const form = new FormData()
  form.set('audio', new Blob([Uint8Array.from(pcmWave(pcm))], { type: 'audio/wav' }), 'audio.wav')
  form.set('ignore_timestamps', 'true')

  let response: Response
  try {
    response = await fetchImpl(FISH_ASR_ENDPOINT, {
      method: 'POST',
      redirect: 'error',
      signal: requestSignal,
      headers: {
        authorization: `Bearer ${apiKey}`,
        model: FISH_ASR_MODEL,
        'user-agent': 'dsh-xiaomi-tts',
      },
      body: form,
    })
  } catch (error) {
    signal.throwIfAborted()
    if (timeout.aborted) throw new Error('passport-asr-timeout')
    if (error instanceof Error && error.name === 'AbortError') throw error
    throw new Error('passport-asr-network-failed')
  }

  const reader = response.body?.getReader()
  if (!reader) throw recognitionError(response.status)
  const chunks: Buffer[] = []
  let size = 0
  try {
    for (;;) {
      const item = await reader.read()
      if (item.done) break
      size += item.value.length
      if (size > MAX_RESPONSE_BYTES) {
        await reader.cancel().catch(() => {})
        throw new Error('passport-asr-invalid-response')
      }
      chunks.push(Buffer.from(item.value))
    }
  } catch (error) {
    signal.throwIfAborted()
    if (timeout.aborted) throw new Error('passport-asr-timeout')
    if (error instanceof Error && error.message === 'passport-asr-invalid-response') throw error
    throw new Error('passport-asr-network-failed')
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }

  const raw = Buffer.concat(chunks, size).toString()
  let data: { text?: unknown; error?: { code?: unknown }; code?: unknown; message?: unknown; detail?: unknown } | undefined
  try {
    data = raw ? JSON.parse(raw) as typeof data : undefined
  } catch {
    if (!response.ok) throw recognitionError(response.status)
    throw new Error('passport-asr-invalid-response')
  }
  if (!response.ok) {
    const code = String(data?.error?.code ?? data?.code ?? data?.message ?? data?.detail ?? '')
    throw recognitionError(response.status, code)
  }
  if (typeof data?.text !== 'string') throw new Error('passport-asr-invalid-response')
  return data.text
}
