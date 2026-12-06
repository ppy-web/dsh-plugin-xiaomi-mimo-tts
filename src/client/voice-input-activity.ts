import { BooleanActivity } from './plugin-activity.js'
const RECORDING_VOICE_INPUT = '[data-voice-activity="recording"]'
const ACTIVE_VOICE_INPUT = `[data-voice-activity="requesting"], ${RECORDING_VOICE_INPUT}, [data-voice-activity="transcribing"]`
const VOICE_INPUT = '[data-voice-activity]'
const COMPOSER_VOICE_INPUT = '[data-composer-card] [data-slot="conversation.input.activity"]'
const RECORDING_METER = `${COMPOSER_VOICE_INPUT} ${RECORDING_VOICE_INPUT} > svg[role="img"][viewBox="0 0 640 40"] > line:last-of-type`
const MICROPHONE_BUTTON = 'button:has(svg[data-icon="dsw-icon-microphone-outline-regular"])'
const STOP_RECORDING_BUTTON = 'button:has(svg[data-icon="dsw-icon-stop-fill-regular"])'
export function isComposerRecordingControl(element: Element): boolean {
  return element.matches('.xmimo-caption-voice-button') || (element.closest(COMPOSER_VOICE_INPUT) !== null
    && (element.matches(MICROPHONE_BUTTON) || element.closest(RECORDING_VOICE_INPUT) !== null))
}
export function readComposerVoiceInput(seat: Element | null) {
  const slot = seat?.querySelector(COMPOSER_VOICE_INPUT); const row = slot?.querySelector(VOICE_INPUT); const phase = row?.getAttribute('data-voice-activity') ?? 'idle'
  const controls = phase === 'idle' ? slot : phase === 'recording' || phase === 'feedback' ? row : null
  const button = controls?.querySelector<HTMLButtonElement>(phase === 'recording' ? STOP_RECORDING_BUTTON : MICROPHONE_BUTTON) ?? null
  const label = button?.getAttribute('aria-label') ?? null
  const disabled = button === null || button.matches(':disabled, [aria-disabled="true"]') || button.closest('[hidden], [inert]') !== null; return { phase, button, label, disabled }
}
export function readComposerRecordingLevel(seat: Element | null): number | undefined {
  const line = seat?.querySelector(RECORDING_METER); const start = line?.getAttribute('y1')?.trim(); const end = line?.getAttribute('y2')?.trim(); if (!start || !end) return undefined
  const height = Number(end) - Number(start); if (!Number.isFinite(height) || height < 2 || height > 36) return undefined; return (height - 2) / 34
}
export class VoiceInputActivity extends BooleanActivity {
  private observer: MutationObserver | null = null
  constructor(private readonly document: Document) { super() }
  start(onRecordingChange?: (recording: boolean) => void): void {
    if (this.observer !== null) return; const isRecording = (): boolean => this.document.querySelector(RECORDING_VOICE_INPUT) !== null
    let recording = onRecordingChange !== undefined && isRecording()
    const hasVoiceNode = (list: ArrayLike<Node>): boolean => {
      for (let i = 0; i < list.length; i += 1) {
        const node = list[i]!; if (node.nodeType !== 1) continue; const element = node as Element; if (element.matches(VOICE_INPUT)) return true
        if ((element.childElementCount === undefined || element.childElementCount > 0) && element.querySelector?.(VOICE_INPUT) !== null && element.querySelector !== undefined) return true
      }
      return false
    }
    const observer = new MutationObserver(records => {
      if (this.observer !== observer) return; let voiceChanged = false
      for (let i = 0; i < records.length; i += 1) {
        const record = records[i]!; if (record.type === 'attributes' || hasVoiceNode(record.addedNodes) || hasVoiceNode(record.removedNodes)) { voiceChanged = true; break }
      }
      if (!voiceChanged) return; this.publish(this.document.querySelector(ACTIVE_VOICE_INPUT) !== null); if (onRecordingChange === undefined || this.observer !== observer) return
      const next = isRecording(); if (next === recording) return; recording = next; onRecordingChange(recording)
    })
    this.observer = observer; observer.observe(this.document, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-voice-activity'] })
    this.publish(this.document.querySelector(ACTIVE_VOICE_INPUT) !== null)
  }
  dispose(): void { this.observer?.disconnect(); this.observer = null; this.publish(false) }
}
