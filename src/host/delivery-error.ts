import { TtsProviderError } from './provider-error.js'

const beforeDelivery = Symbol.for('dsh-xiaomi-tts.synthesis-before-delivery')
const NOT_RETRYABLE = new Set([
  'text-required', 'text-too-long', 'invalid-text-limit', 'invalid-duration-limit', 'speech-too-long',
  'audio-too-large', 'tts-canceled', 'speech-engine-changed', 'speech-service-disposed',
  'speech-delivery-unavailable', 'automatic-speech-disabled',
])

export function markSynthesisBeforeDelivery(error: unknown): void {
  if (error instanceof TtsProviderError && !NOT_RETRYABLE.has(error.code)) {
    Object.defineProperty(error, beforeDelivery, { value: true, configurable: true })
  }
}

export function synthesisFailedBeforeDelivery(error: unknown): boolean {
  return error instanceof TtsProviderError && (error as unknown as Record<symbol, unknown>)[beforeDelivery] === true
}
