import { TTS_DESKTOP_WRITE_HEADER } from '../../constants.js'
import type { TtsSelection } from '../../types/providers.js'
import { externalEngine, splitExternalText } from '../engine-state.js'
import { hostRoute } from '../host-route.js'
import { splitProviderText } from '../../text/split-provider-text.js'
import { supportsXiaomiAudioTags, prepareProviderTtsText, splitBreezeTtsSegments, splitTtsSegments } from '../shared.js'
export function clampVolume(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 1
}
export function postTtsRoute(route: string, body: unknown, signal: AbortSignal, accept?: string): Promise<Response> {
  return fetch(hostRoute(route), {
    method: 'POST', headers: { 'content-type': 'application/json', ...(accept ? { accept } : {}), [TTS_DESKTOP_WRITE_HEADER]: '1' }, body: JSON.stringify(body), signal,
  })
}
export function releaseAudioElement(audio: HTMLAudioElement, url?: string | null): void {
  audio.pause(); audio.removeAttribute('src'); audio.load(); if (url) URL.revokeObjectURL(url)
}
export function splitSelectionSegments(text: string, selection?: TtsSelection, maxTextLength = 12000, prepared = false): string[] {
  if (externalEngine()) return splitExternalText(text, maxTextLength, undefined, prepared)
  return splitBuiltinSegments(text, selection, maxTextLength, prepared)
}

export function splitBuiltinSegments(text: string, selection: TtsSelection | undefined, maximum: number, prepared = false): string[] {
  if (selection?.provider === 'breeze') return splitBreezeTtsSegments(text, maximum, prepared)
  const tags = supportsXiaomiAudioTags(selection ?? {}) ? true : [] as string[]
  const pieces = prepared ? [text] : splitTtsSegments(text, undefined, undefined, value => prepareProviderTtsText(value, selection ?? {}))
  return pieces.flatMap(piece => splitProviderText(piece, maximum, tags))
}
export async function readHttpErrorPayload(response: Response): Promise<{ code: string; message: string; upstreamCode: string }> {
  let code = '', message = '', upstreamCode = ''
  try {
    const body = await response.json() as { error?: unknown; message?: unknown; upstreamCode?: unknown }; if (typeof body.error === 'string') code = body.error
    if (typeof body.message === 'string') message = body.message
    if (typeof body.upstreamCode === 'string') upstreamCode = body.upstreamCode
  } catch {
    // Non-JSON error bodies fall back to status-based mapping.
  }
  return { code, message, upstreamCode }
}
