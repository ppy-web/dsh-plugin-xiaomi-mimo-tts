// Dev-only interaction gallery. A synthetic stream drives the real AudioWorklet, never a physical microphone.
import { useState, type ComponentProps } from 'react'
import { createRoot } from 'react-dom/client'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { PreviewSettingsScope } from './mock-settings.js'
import { CallEntry, VoiceCallButton } from '../../src/client/call/call-entry.js'
import { createSoundEffectsController, installClickSounds } from '../../src/client/sound-effects/index.js'
import { DEFAULT_SOUND_SETTINGS } from '../../src/types/sound.js'
import { ReadingCaptionBar } from '../../src/client/conversation/reading-caption-bar.js'
import { SessionPlaybackObserver } from '../../src/client/conversation/session-playback-observer.js'
import { LiveSpeechController, LocalSpeechController } from '../../src/client/playback/index.js'
import { AutomaticReading } from '../../src/client/conversation/automatic-reading.js'
import { PlaybackController } from '../../src/client/playback/playback-controller.js'
import { ReadingCaptions } from '../../src/client/playback/reading-captions.js'
import { unrestrictedAudioFocus } from '../../src/client/playback/tab-audio-focus.js'
import { CORE_CLIENT_STYLES } from '../../src/client/style/core.js'
import { ensureClientStyle } from '../../src/client/style/inject.js'
import { zh, en } from '../../src/client/localization.js'
import { installPreviewHostIcons } from './host-icons.js'
import './preview.css'

ensureClientStyle('core', CORE_CLIENT_STYLES)
installPreviewHostIcons()
const params = new URLSearchParams(location.search)
const copy = params.has('en') ? en : zh
document.documentElement.dataset.theme = params.get('theme') ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
const entry = new CallEntry()
const cues: string[] = []
const sounds = createSoundEffectsController()
const soundSettings = { enabled: true, clickSounds: true, taskSounds: true, volume: .25, pack: DEFAULT_SOUND_SETTINGS.soundPack }
sounds.update(soundSettings)
installClickSounds({} as Parameters<typeof installClickSounds>[0], { ...sounds, play(cue) {
  cues.push(cue)
  document.querySelector('#cues')!.textContent = cues.join(' · ')
  sounds.play(cue)
} }, () => soundSettings)
const captions = new ReadingCaptions()
const playback = new PlaybackController(undefined, captions)
const automaticReading = new AutomaticReading()
const local = new LocalSpeechController(captions)
const live = new LiveSpeechController(undefined, captions)
local.setStateChangeListener((id, message, state, error) => playback.updateLivePlayback(id, message, state, 'system', error))
let speechEnd: number
Object.defineProperty(window, 'speechSynthesis', { value: {
  getVoices: () => [{ lang: 'zh-CN', voiceURI: 'demo' }],
  speak(utterance: SpeechSynthesisUtterance) {
    utterance.dispatchEvent(new Event('start'))
    speechEnd = window.setTimeout(() => utterance.dispatchEvent(new Event('end')), 5000)
  },
  cancel() { clearTimeout(speechEnd) },
} })
Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: class {
  onstart?: () => void
  onend?: () => void
  dispatchEvent(event: Event) { if (event.type === 'start') this.onstart?.(); else this.onend?.() }
} })
const sessionId = 'gallery'
playback.activateSession(sessionId)
const input = new AudioContext()
const output = input.createMediaStreamDestination()
const devices = [{ deviceId: 'a', label: '模拟麦克风 A', kind: 'audioinput' }, { deviceId: 'b', label: '模拟麦克风 B', kind: 'audioinput' }]
Object.defineProperty(navigator.mediaDevices, 'enumerateDevices', { value: async () => devices })
Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async (options: { audio: { deviceId?: { exact: string } } }) => {
  const stream = output.stream.clone()
  Object.defineProperty(stream.getAudioTracks()[0], 'getSettings', { value: () => ({ deviceId: options.audio.deviceId?.exact ?? 'a' }) })
  return stream
} })
let phrase = '说说今天的计划。'
let unavailable = false
window.fetch = async (url, options) => {
  if (!String(url).includes('call-transcribe')) return Response.json({ configured: false, supported: false })
  await new Promise(resolve => setTimeout(resolve, 500))
  if (unavailable) return Response.json({}, { status: 503 })
  if (options?.method !== 'POST') return Response.json({ ready: true })
  if (!(options.body instanceof ArrayBuffer) || options.body.byteLength < 6400) return Response.json({}, { status: 400 })
  return Response.json({ text: phrase })
}
function talk() {
  void input.resume()
  const oscillator = input.createOscillator()
  oscillator.connect(output)
  oscillator.start()
  oscillator.stop(input.currentTime + 1.2)
}

const subscribe = () => () => {}
const status = { openState: 'open', running: false, blank: !params.has('active'), removed: false, subagent: null }
const settings = new PreviewSettingsScope()
void settings.set('enabled', !params.has('off'))
void settings.set('voiceCallEnabled', !params.has('disabled'))
void settings.set('autoPlay', false)
void settings.set('localSpeechMode', 'local-first')
void settings.set('showAudioResponse', !params.has('noOrb'))
if (params.has('style')) void settings.set('audioResponseStyle', params.get('style'))
let log: (value: string) => void
let speak: number
let done: number
let refresh: () => void
let turn = 0
let partial: unknown = null
let observed = { sessionId, turn, duringRun: false }
function stopAllPlayback() {
  local.interrupt()
  live.interrupt()
  playback.resetAutomaticPlayback()
  playback.interrupt()
}
const binding = { session: { getSnapshot: () => status, async cancel() {
  clearTimeout(speak)
  clearTimeout(done)
  status.running = false
  partial = null
  log('cancel')
  return { ok: true }
}, async prompt(content: { text: string }[], mode: string) {
  clearTimeout(speak)
  clearTimeout(done)
  status.blank = false
  status.running = true
  partial = null
  observed = { sessionId, turn: ++turn, duringRun: true }
  log(mode + ' · ' + content[0].text)
  speak = window.setTimeout(() => {
    partial = { turn, step: 0, blocks: [{ kind: 'text', text: '先把今天最重要的一件事定下来，再安排下午的时间。你想从哪里开始呢？' }] }
    refresh()
    done = window.setTimeout(() => { status.running = false; partial = null; refresh() }, 5500)
  }, 1500)
  return { ok: true }
} } }
const props = {
  entry, sessionId, observedTurns: { subscribe, getSnapshot: () => observed }, sessions: { binding: () => binding, retainInfo: () => ({ subscribe, getSnapshot: () => ({ retainedBy: { mainView: 1 } }) }) },
  audioFocus: unrestrictedAudioFocus, automaticReading, captions, playback, stopAllPlayback,
  t: (key: keyof typeof zh) => copy[key], settings,
  useAccess: () => true,
  useSession: (select: (value: typeof status) => unknown) => select(status),
} as unknown as ComponentProps<typeof ReadingCaptionBar>
function Gallery() {
  const [messages, update] = useState<string[]>([])
  const [, redraw] = useState(0)
  refresh = () => redraw(i => i + 1)
  const chat = { timeline: { turnOrder: [] }, legacy: { partial, nodes: [] } }
  const observer = {
    ...props, local, live, observedTurns: { subscribe, getSnapshot: () => observed }, useChat: (select: (value: typeof chat) => unknown) => select(chat),
  } as unknown as ComponentProps<typeof SessionPlaybackObserver>
  log = message => update(previous => [...previous, message])
  return <div style={{ padding: 24, maxWidth: 580 }}>
    <h3>实时通话 · 模拟会话</h3>
    <p>仅使用合成信号。不会打开麦克风或连接语音服务。</p>
    <input aria-label="模拟转写" defaultValue={phrase} onChange={e => { phrase = e.target.value }} />
    <Button variant="outline" onClick={talk}>模拟说话</Button>
    <Button onClick={() => { unavailable = !unavailable }}>切换识别器可用性</Button>
    <label><input type="checkbox" defaultChecked={!params.has('disabled')} onChange={e => void settings.set('voiceCallEnabled', e.target.checked)} />实时通话</label>
    <label><input type="checkbox" defaultChecked onChange={e => { soundSettings.clickSounds = e.target.checked }} />点击音效</label>
    <div data-content-phase={status.blank ? 'hero' : 'active'}>
      <div data-conversation-scroll="">
        <div data-slot="conversation.session"><div data-chat-following-tail="" /></div>
        <div data-composer-seat="">
          <div data-slot="conversation.input.dock">
            <SessionPlaybackObserver {...observer} />
            <div data-slot-item=""><ReadingCaptionBar {...props} /></div>
          </div>
          <div style={{ borderRadius: 20, padding: 14, background: 'var(--dsw-alias-bg-secondary)', border: '1px solid var(--dsw-alias-border-primary)' }}>
            {status.blank ? '新对话' : '发送消息'}
            <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 6 }}>
              <VoiceCallButton entry={entry} t={props.t} sessionId={sessionId} />
              <span>deepseek-flash · routing group High</span>
            </div>
          </div>
        </div>
      </div>
    </div>
    <p>UISFX <output id="cues" /></p>
    {messages.map((message, i) => <p key={i}>{message}</p>)}
  </div>
}
createRoot(document.getElementById('root')!).render(<Gallery />)
