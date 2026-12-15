// Dev-only interaction gallery. A synthetic stream drives the real AudioWorklet, never a physical microphone.
import { useState, type ComponentProps } from 'react'
import { createRoot } from 'react-dom/client'
import { Button, SegmentedControl, Switch, Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { PreviewSettingsScope } from './mock-settings.js'
import { CallEntry, VoiceCallButton } from '../../src/client/call/call-entry.js'
import { CallLoadingStage } from '../../src/client/call/call-loading-stage.js'
import { CallStage } from '../../src/client/call/call-stage.js'
import { CallLive2dStage } from '../../src/client/call/call-live2d-stage.js'
import callStyle from '../../src/client/call/call.css?raw'
import { CALL_AVATARS, type CallAvatarMode } from '../../src/types/voice-call.js'
import type { OrbState } from '../../src/client/conversation/voiceorbs/lib/orb-state.js'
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
ensureClientStyle('call', callStyle)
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
const originalFetch = window.fetch.bind(window)
window.fetch = async (url, options) => {
  if (String(url).includes('.livliv')) return originalFetch(url, options)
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

const sessionListeners = new Set<() => void>()
const notifySession = () => { for (const listener of sessionListeners) listener() }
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
function onSteer(id: string) {
  local.allowNextStep(id, observed.turn)
  live.allowNextStep(id, observed.turn)
  playback.rearmCallSteer(id)
}
const binding = { session: { getSnapshot: () => status, subscribe(listener: () => void) { sessionListeners.add(listener); return () => { sessionListeners.delete(listener) } }, async cancel() {
  clearTimeout(speak)
  clearTimeout(done)
  status.running = false
  partial = null
  notifySession()
  log('cancel')
  return { ok: true }
}, async prompt(content: { text: string }[], mode: string) {
  clearTimeout(speak)
  clearTimeout(done)
  status.blank = false
  status.running = true
  partial = null
  observed = { sessionId, turn: ++turn, duringRun: true }
  notifySession()
  log(mode + ' · ' + content[0].text)
  speak = window.setTimeout(() => {
    partial = { turn, step: 0, blocks: [{ kind: 'text', text: '先把今天最重要的一件事定下来，再安排下午的时间。你想从哪里开始呢？' }] }
    refresh()
    done = window.setTimeout(() => { status.running = false; partial = null; notifySession(); refresh() }, 5500)
  }, 1500)
  return { ok: true }
} } }
const props = {
  entry, sessionId, observedTurns: { subscribe, getSnapshot: () => observed }, sessions: { binding: () => binding, retainInfo: () => ({ subscribe, getSnapshot: () => ({ retainedBy: { mainView: 1 } }) }) },
  audioFocus: unrestrictedAudioFocus, automaticReading, captions, playback, stopAllPlayback, onSteer,
  t: (key: keyof typeof zh) => copy[key], settings,
  useAccess: () => true,
  useSession: (select: (value: typeof status) => unknown) => select(status),
} as unknown as ComponentProps<typeof ReadingCaptionBar>
const STAGE_STATES: readonly OrbState[] = ['connecting', 'idle', 'listening', 'thinking', 'speaking', 'disabled', 'error']
const AVATAR_OPTIONS: Record<CallAvatarMode, 'call.avatarWhale' | 'call.avatarLive2dBust' | 'call.avatarLive2dFull'> = {
  whale: 'call.avatarWhale', 'live2d-bust': 'call.avatarLive2dBust', 'live2d-full': 'call.avatarLive2dFull',
}
function Gallery() {
  const [messages, update] = useState<string[]>([])
  const [callEnabled, setCallEnabled] = useState(!params.has('disabled'))
  const [avatarMode, setAvatarMode] = useState<CallAvatarMode>(() => {
    const raw = params.get('avatar')
    return raw === 'live2d-bust' || raw === 'live2d-full' ? raw : 'whale'
  })
  const [demoLevel, setDemoLevel] = useState(.65)
  const [, redraw] = useState(0)
  refresh = () => redraw(i => i + 1)
  const chat = { timeline: { turnOrder: [] }, legacy: { partial, nodes: [] } }
  const observer = {
    ...props, local, live, observedTurns: { subscribe, getSnapshot: () => observed }, useChat: (select: (value: typeof chat) => unknown) => select(chat),
  } as unknown as ComponentProps<typeof SessionPlaybackObserver>
  log = message => update(previous => [...previous, message])
  return <div style={{ padding: 24, maxWidth: 680 }}>
    <h3>实时通话 · 模拟会话</h3>
    <p>仅使用合成信号。不会打开麦克风或连接语音服务。</p>
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '10px 14px', marginBottom: 14, borderRadius: 12, background: 'var(--dsw-alias-bg-layer-1)', border: '0.5px solid var(--dsw-alias-border-l2)' }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
        <div className="xmimo-tts-announcement-heading">
          <span>{props.t('call.title')}</span>
          <Tag tone="warning">{props.t('call.experimental')}</Tag>
        </div>
        <small style={{ color: 'var(--dsw-alias-label-secondary)' }}>{props.t('call.hint')}</small>
      </div>
      <Switch checked={callEnabled} label={props.t('call.title')} onChange={checked => { setCallEnabled(checked); void settings.set('voiceCallEnabled', checked) }} />
    </div>
    <input aria-label="模拟转写" defaultValue={phrase} onChange={e => { phrase = e.target.value }} />
    <Button variant="outline" onClick={talk}>模拟说话</Button>
    <Button onClick={() => { unavailable = !unavailable }}>切换识别器可用性</Button>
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
    <h4 style={{ margin: '20px 0 8px' }}>通话形象舞台 · 全状态预览</h4>
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12, marginBottom: 12 }}>
      <SegmentedControl id="gallery-avatar" label={props.t('call.avatar')} value={avatarMode}
        options={CALL_AVATARS.map(mode => ({ value: mode, label: props.t(AVATAR_OPTIONS[mode]) }))}
        onChange={next => { setAvatarMode(next); void settings.set('voiceCallAvatar', next) }} />
      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
        模拟收音音量
        <input type="range" min={0} max={1} step={0.05} value={demoLevel} onChange={e => setDemoLevel(Number(e.target.value))} />
        <span>{Math.round(demoLevel * 100)}%</span>
      </label>
    </div>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 12 }}>
      {STAGE_STATES.map(stageState => <div key={stageState} style={{ padding: 10, borderRadius: 16, background: 'var(--dsw-alias-bg-layer-2)', textAlign: 'center' }}>
        {stageState === 'connecting'
          ? <CallLoadingStage avatarMode={avatarMode} />
          : avatarMode === 'whale'
            ? <CallStage state={stageState} captions={captions} readLevel={() => demoLevel} />
            : <CallLive2dStage mode={avatarMode} state={stageState} captions={captions} readLevel={() => demoLevel} />}
        <small style={{ color: 'var(--dsw-alias-label-secondary)' }}>{stageState}</small>
      </div>)}
    </div>
    <p>UISFX <output id="cues" /></p>
    {messages.map((message, i) => <p key={i}>{message}</p>)}
  </div>
}
createRoot(document.getElementById('root')!).render(<Gallery />)
