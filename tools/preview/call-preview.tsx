import { Suspense, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentProps } from 'react'
import { Button, SegmentedControl, Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { IncomingWindow } from '../../src/client/call/incoming-window.js'
import { CallEntry, VoiceCallButton } from '../../src/client/call/call-entry.js'
import { CallOverlay } from '../../src/client/call/call-overlay.js'
import { CallLive2dStage } from '../../src/client/call/call-window-surface.js'
import { CallLoadingStage } from '../../src/client/call/call-loading-stage.js'
import { CallStage } from '../../src/client/call/call-stage.js'
import callStyle from '../../src/client/call/call-styles.js'
import { AutomaticReading } from '../../src/client/conversation/automatic-reading.js'
import { ReadingCaptionBar } from '../../src/client/conversation/reading-caption-bar.js'
import { SessionPlaybackObserver } from '../../src/client/conversation/session-playback-observer.js'
import type { OrbState } from '../../src/client/conversation/voiceorbs/lib/orb-state.js'
import type { Translate } from '../../src/client/localization.js'
import { LiveSpeechController, LocalSpeechController } from '../../src/client/playback/index.js'
import { PlaybackController } from '../../src/client/playback/playback-controller.js'
import { ReadingCaptions } from '../../src/client/playback/reading-captions.js'
import { unrestrictedAudioFocus } from '../../src/client/playback/tab-audio-focus.js'
import { FieldInfo } from '../../src/client/settings/controls/field-info.js'
import { resolvedSettingsSnapshot } from '../../src/client/settings/scope.js'
import { getCallSettingsWrites } from '../../src/client/settings/call-settings-writes.js'
import { installClickSounds } from '../../src/client/sound-effects/index.js'
import type { SoundEffectsController } from '../../src/client/sound-effects/types.js'
import { useClientStyle } from '../../src/client/style/inject.js'
import type { ResolvedTtsSettings } from '../../src/types/settings.js'
import { CALL_AVATARS, type CallAvatarMode } from '../../src/types/voice-call.js'
import { PreviewSettingsScope } from './mock-settings.js'
import type { PreviewLocale } from './preview-copy.js'

const SESSION_ID = 'preview-call'
const OTHER_SESSION_ID = 'preview-other'
const STAGE_STATES: readonly OrbState[] = ['connecting', 'idle', 'listening', 'thinking', 'speaking', 'disabled', 'error']
const AVATAR_LABELS: Record<CallAvatarMode, 'call.avatarWhale' | 'call.avatarLive2dBust' | 'call.avatarLive2dFull'> = {
  whale: 'call.avatarWhale',
  'live2d-bust': 'call.avatarLive2dBust',
  'live2d-full': 'call.avatarLive2dFull',
}

const CALL_PREVIEW_COPY = {
  zh: {
    notice: '仅使用浏览器合成信号模拟麦克风与转写，不会申请真实麦克风权限或连接外部语音服务。',
    phraseLabel: '模拟转写文本',
    incomingReason: '今日计划提醒',
    greeting: '早上好，今天的计划已经整理好了，想听听吗？',
    defaultPhrase: '说说今天的计划。',
    replyText: '先把今天最重要的一件事定下来，再安排下午的时间。你想从哪里开始呢？',
    talk: '模拟说话',
    reply: '模拟回复',
    autoPlay: '自动播报',
    asrOn: '识别器：可用',
    asrOff: '识别器：不可用 (503)',
    clickSounds: '点击音效',
    blankChat: '新对话态',
    keepOnSwitch: '切走保持通话（独占）',
    chatA: '会话 A（日报任务）',
    chatB: '会话 B（其他对话）',
    composerNew: '新对话 · 点右侧电话图标或响应球即可发起模拟通话',
    composerActive: '发送消息 · 点右侧电话图标或上方响应球发起模拟通话',
    composerLocked: '当前正在「会话 A」独占通话中，本会话朗读与通话入口已禁用',
    stageTitle: '通话形象舞台 · 全状态预览',
    stageHint: '点击鲸鱼娘或 Live2D 人物可触发轻触互动。这里和通话弹窗设置中的形象会同步更新。',
    micLevel: '模拟收音音量',
    cues: '音效触发',
    events: '模拟发送记录',
    clear: '清空',
    emptyEvents: '点「模拟来电」后接听，或点电话图标拨打。接通后点「模拟说话」体验对话。',
    mockMicA: '模拟麦克风 A',
    mockMicB: '模拟麦克风 B',
    states: {
      connecting: 'connecting · 呼叫中',
      idle: 'idle · 待机',
      listening: 'listening · 收音中',
      thinking: 'thinking · 思考中',
      speaking: 'speaking · 说话对口型',
      disabled: 'disabled · 已静音',
      error: 'error · 异常',
    },
  },
  en: {
    notice: 'Uses synthetic Web Audio signals only. Never opens a real microphone or connects to external speech APIs.',
    phraseLabel: 'Simulated transcript',
    defaultPhrase: 'Let us plan today.',
    replyText: 'Let us pick the single most important task first, then schedule the afternoon. Where would you like to start?',
    talk: 'Simulate speech',
    reply: 'Simulate reply',
    autoPlay: 'Auto-play',
    asrOn: 'Recognizer: ready',
    asrOff: 'Recognizer: unavailable (503)',
    clickSounds: 'Click sounds',
    blankChat: 'Blank chat',
    keepOnSwitch: 'Keep across chats (exclusive)',
    chatA: 'Chat A (Daily brief)',
    chatB: 'Chat B (Other chat)',
    composerNew: 'New chat · Click the phone icon on the right to start a simulated call',
    composerActive: 'Send a message · Click the phone icon or orb above to start a simulated call',
    composerLocked: 'Exclusive call active in Chat A — call and playback controls are disabled here',
    stageTitle: 'Call avatar stage · All states',
    stageHint: 'Click Whale Girl or the Live2D character to poke/interact. The avatar here and the avatar in Call Settings stay in sync.',
    micLevel: 'Simulated mic level',
    cues: 'UISFX cues',
    events: 'Simulated turns',
    clear: 'Clear',
    incomingReason: 'Daily planning reminder',
    greeting: 'Good morning! Your plan for today is ready. Shall we go over it?',
    emptyEvents: 'Answer a simulated call or click the phone icon, then select "Simulate speech" to test a full turn.',
    mockMicA: 'Mock Microphone A',
    mockMicB: 'Mock Microphone B',
    states: {
      connecting: 'connecting',
      idle: 'idle',
      listening: 'listening',
      thinking: 'thinking',
      speaking: 'speaking',
      disabled: 'disabled',
      error: 'error',
    },
  },
} as const

interface CallPreviewProps {
  locale: PreviewLocale
  t: Translate
  soundEffects: SoundEffectsController
  soundPreferences: Pick<ResolvedTtsSettings, 'soundEnabled' | 'soundPack' | 'soundVolume' | 'voiceCallRingtone'>
  onOpenCallSettings: () => void
}

export function CallPreview({ locale, t, soundEffects, soundPreferences, onOpenCallSettings }: CallPreviewProps) {
  useClientStyle('call', callStyle)
  const copy = CALL_PREVIEW_COPY[locale]
  const { soundEnabled, soundPack, soundVolume, voiceCallRingtone } = soundPreferences
  const [phrase, setPhrase] = useState<string>(copy.defaultPhrase)
  const [ringing, setRinging] = useState(false)
  const [unavailable, setUnavailable] = useState(false)
  const [clickSoundsEnabled, setClickSoundsEnabled] = useState(true)
  const [blankChat, setBlankChat] = useState(false)
  const [currentChat, setCurrentChat] = useState<string>(SESSION_ID)
  const [demoLevel, setDemoLevel] = useState(.65)
  const [cues, setCues] = useState<string[]>([])
  const [events, setEvents] = useState<string[]>([])
  const [, redraw] = useState(0)

  const phraseRef = useRef(phrase)
  const unavailableRef = useRef(unavailable)
  const clickSoundsRef = useRef(clickSoundsEnabled)
  const replyTextRef = useRef<string>(copy.replyText)
  const localeRef = useRef(locale)
  phraseRef.current = phrase
  unavailableRef.current = unavailable
  clickSoundsRef.current = clickSoundsEnabled
  replyTextRef.current = copy.replyText
  localeRef.current = locale

  useEffect(() => {
    setPhrase(previous => previous === CALL_PREVIEW_COPY.zh.defaultPhrase || previous === CALL_PREVIEW_COPY.en.defaultPhrase ? copy.defaultPhrase : previous)
  }, [copy.defaultPhrase])

  const runtime = useMemo(() => {
    const captions = new ReadingCaptions()
    const playback = new PlaybackController(undefined, captions)
    const automaticReading = new AutomaticReading()
    const local = new LocalSpeechController(captions)
    const live = new LiveSpeechController(undefined, captions)
    local.setStateChangeListener((id, message, state, error) => playback.updateLivePlayback(id, message, state, 'system', error))
    playback.activateSession(SESSION_ID)

    const settings = new PreviewSettingsScope()
    void settings.set('voiceCallEnabled', true)
    void settings.set('autoPlay', false)
    void settings.set('localSpeechMode', 'local-first')
    void settings.set('showAudioResponse', true)

    const sessionListeners = new Set<() => void>()
    const retainListeners = new Map<string, Set<() => void>>()
    const chatListeners = new Set<() => void>()
    const listListeners = new Set<() => void>()
    let activeViewId = SESSION_ID
    const notifySession = () => { for (const listener of sessionListeners) listener() }
    const notifyChat = () => { for (const listener of chatListeners) listener() }
    const notifyRetain = (id: string) => {
      for (const listener of retainListeners.get(id) ?? []) listener()
      for (const listener of listListeners) listener()
    }
    const status = { openState: 'open', running: false, blank: false, removed: false, subagent: null }
    const otherStatus = { openState: 'open', running: false, blank: false, removed: false, subagent: null }
    let turn = 0
    let partial: { turn: number; step: number; blocks: { kind: string; text: string }[] } | null = null
    let observed = { sessionId: SESSION_ID, turn: 0, duringRun: false }
    let speakTimer = 0
    let doneTimer = 0
    let inputContext: AudioContext | null = null
    let outputDest: MediaStreamAudioDestinationNode | null = null
    let logHandler: (entry: string) => void = () => {}
    let redrawHandler: () => void = () => {}

    const ensureAudioGraph = () => {
      if (!inputContext) {
        inputContext = new AudioContext()
        outputDest = inputContext.createMediaStreamDestination()
      }
      return { inputContext, outputDest: outputDest! }
    }

    const stopAllPlayback = () => {
      local.interrupt()
      live.interrupt()
      playback.resetAutomaticPlayback()
      playback.interrupt()
    }

    const onSteer = (id: string) => {
      local.allowNextStep(id, observed.turn)
      live.allowNextStep(id, observed.turn)
      playback.rearmCallSteer(id)
    }

    const binding = {
      sessionId: SESSION_ID,
      session: {
        getSnapshot: () => status,
        subscribe(listener: () => void) {
          sessionListeners.add(listener)
          return () => { sessionListeners.delete(listener) }
        },
        async cancel() {
          window.clearTimeout(speakTimer)
          window.clearTimeout(doneTimer)
          status.running = false
          partial = null
          notifySession()
          notifyChat()
          redrawHandler()
          logHandler('cancel')
          return { ok: true }
        },
        async prompt(content: { text: string }[], mode: string) {
          window.clearTimeout(speakTimer)
          window.clearTimeout(doneTimer)
          status.blank = false
          status.running = true
          partial = null
          observed = { sessionId: SESSION_ID, turn: ++turn, duringRun: true }
          notifySession()
          notifyChat()
          redrawHandler()
          logHandler(`${mode} · ${content[0]?.text ?? ''}`)
          speakTimer = window.setTimeout(() => {
            partial = { turn, step: 0, blocks: [{ kind: 'text', text: replyTextRef.current }] }
            notifyChat()
            redrawHandler()
            doneTimer = window.setTimeout(() => {
              status.running = false
              partial = null
              notifySession()
              notifyChat()
              redrawHandler()
            }, 5500)
          }, 1200)
          return { ok: true }
        },
      },
    }

    const otherBinding = {
      sessionId: OTHER_SESSION_ID,
      session: {
        getSnapshot: () => otherStatus,
        subscribe: () => () => {},
        async cancel() { return { ok: true } },
        async prompt() { return { ok: true } },
      },
    }

    const retainCounts = new Map<string, number>()
    const retainSourceCache = new Map<string, { subscribe: (listener: () => void) => () => void; getSnapshot: () => { retainedBy: Record<string, number>; retainedFacets?: { conversation: number } } }>()
    const getRetainSource = (id: string) => {
      let source = retainSourceCache.get(id)
      if (!source) {
        const listeners = new Set<() => void>()
        retainListeners.set(id, listeners)
        source = {
          subscribe(listener: () => void) {
            listeners.add(listener)
            return () => { listeners.delete(listener) }
          },
          getSnapshot: () => {
            const voiceCall = retainCounts.get(id) ?? 0
            const mainView = activeViewId === id ? 1 : 0
            return {
              retainedBy: { ...(mainView ? { mainView } : {}), ...(voiceCall ? { voiceCall } : {}) },
              ...(mainView || voiceCall ? { retainedFacets: { conversation: mainView + voiceCall } } : {}),
            }
          },
        }
        retainSourceCache.set(id, source)
      }
      return source
    }

    const sessions = {
      binding: (id: string) => id === SESSION_ID ? binding : id === OTHER_SESSION_ID ? otherBinding : undefined,
      retainInfo: (id: string) => getRetainSource(id),
      retain(id: string) {
        retainCounts.set(id, (retainCounts.get(id) ?? 0) + 1)
        notifyRetain(id)
        const target = id === SESSION_ID ? binding : otherBinding
        return {
          sessionId: id,
          binding: target,
          ready: Promise.resolve(target),
          release() {
            const next = Math.max(0, (retainCounts.get(id) ?? 0) - 1)
            if (next === 0) retainCounts.delete(id)
            else retainCounts.set(id, next)
            notifyRetain(id)
          },
          [Symbol.dispose]() { this.release() },
        }
      },
      list: {
        subscribe(listener: () => void) {
          listListeners.add(listener)
          return () => { listListeners.delete(listener) }
        },
        getSnapshot: () => ({
          phase: 'ready',
          ids: [SESSION_ID, OTHER_SESSION_ID],
          byId: {
            [SESSION_ID]: { id: SESSION_ID, displayTitle: CALL_PREVIEW_COPY[localeRef.current].chatA, running: status.running, blank: status.blank, updatedAt: 0, retainedBy: getRetainSource(SESSION_ID).getSnapshot().retainedBy },
            [OTHER_SESSION_ID]: { id: OTHER_SESSION_ID, displayTitle: CALL_PREVIEW_COPY[localeRef.current].chatB, running: false, blank: false, updatedAt: 0, retainedBy: getRetainSource(OTHER_SESSION_ID).getSnapshot().retainedBy },
          },
          projectionsBySession: {},
        }),
      },
    }

    const makeChat = () => {
      const nodes = partial ? [{ kind: 'assistant-step', anchorSeq: 1, data: { ...partial, status: 'running' } }] : []
      return {
        order: [],
        nodes: { get: () => undefined, values: () => nodes },
        locations: { getTurn: () => [], getStep: () => [] },
        timeline: { turnOrder: [], turns: new Map() },
      }
    }
    let latestChat = makeChat()
    const chatSource = {
      subscribe(listener: () => void) {
        chatListeners.add(listener)
        return () => { chatListeners.delete(listener) }
      },
      getSnapshot: () => latestChat,
    }
    chatListeners.add(() => { latestChat = makeChat() })
    const uiConversation = {
      binding: () => ({ target: () => chatSource }),
    }

    const entry = new CallEntry(sessions as unknown as ConstructorParameters<typeof CallEntry>[0])

    const setActiveView = (nextId: string) => {
      if (activeViewId === nextId) return
      const previous = activeViewId
      activeViewId = nextId
      notifyRetain(previous)
      notifyRetain(nextId)
    }

    const talk = () => {
      const { inputContext: ctx, outputDest: dest } = ensureAudioGraph()
      void ctx.resume()
      const oscillator = ctx.createOscillator()
      oscillator.frequency.value = 220
      oscillator.connect(dest)
      oscillator.start()
      oscillator.stop(ctx.currentTime + 1.2)
    }

    const setBlank = (next: boolean) => {
      status.blank = next
      notifySession()
      redrawHandler()
    }

    const dispose = () => {
      window.clearTimeout(speakTimer)
      window.clearTimeout(doneTimer)
      entry.dispose()
      stopAllPlayback()
      if (inputContext) {
        void inputContext.close().catch(() => {})
        inputContext = null
        outputDest = null
      }
    }

    return {
      entry,
      captions,
      playback,
      automaticReading,
      local,
      live,
      settings,
      status,
      otherStatus,
      binding,
      sessions,
      uiConversation,
      stopAllPlayback,
      onSteer,
      ensureAudioGraph,
      setActiveView,
      talk,
      setBlank,
      dispose,
      getObserved: () => observed,
      getPartial: () => partial,
      setHandlers: (nextLog: (value: string) => void, nextRedraw: () => void) => {
        logHandler = nextLog
        redrawHandler = nextRedraw
      },
    }
  }, [])

  useEffect(() => {
    runtime.setHandlers(
      value => setEvents(previous => [...previous.slice(-11), value]),
      () => redraw(value => value + 1),
    )
  }, [runtime])

  useEffect(() => {
    runtime.setBlank(blankChat)
  }, [blankChat, runtime])

  useEffect(() => {
    runtime.setActiveView(currentChat)
  }, [currentChat, runtime])

  useEffect(() => {
    const soundSettings = { enabled: true, clickSounds: true, taskSounds: true, volume: soundVolume, pack: soundPack }
    soundEffects.update(soundSettings)
    const removeClickSounds = installClickSounds(
      {} as Parameters<typeof installClickSounds>[0],
      {
        ...soundEffects,
        play(cue) {
          if (!clickSoundsRef.current) return
          setCues(previous => [...previous.slice(-11), cue])
          soundEffects.play(cue)
        },
      },
      () => ({ ...soundSettings, clickSounds: clickSoundsRef.current }),
    )

    // Scope fetch, mediaDevices, and speechSynthesis mocks strictly to this view and restore cleanly on unmount.
    const previousFetch = window.fetch.bind(window)
    window.fetch = async (input, init) => {
      const rawUrl = input instanceof Request ? input.url : String(input)
      if (!rawUrl.includes('call-transcribe')) return previousFetch(input, init)
      await new Promise(resolve => window.setTimeout(resolve, 420))
      if (unavailableRef.current) return Response.json({}, { status: 503 })
      if (init?.method !== 'POST') return Response.json({ ready: true })
      if (!(init.body instanceof ArrayBuffer) || init.body.byteLength < 6400) return Response.json({}, { status: 400 })
      return Response.json({ text: phraseRef.current })
    }

    const mediaDevices = navigator.mediaDevices
    const prevEnumerate = mediaDevices ? Object.getOwnPropertyDescriptor(mediaDevices, 'enumerateDevices') : undefined
    const prevGetUserMedia = mediaDevices ? Object.getOwnPropertyDescriptor(mediaDevices, 'getUserMedia') : undefined
    const prevMediaDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices')
    const mockMediaDevices = mediaDevices ?? ({} as MediaDevices)
    if (!mediaDevices) {
      Object.defineProperty(navigator, 'mediaDevices', { value: mockMediaDevices, configurable: true })
    }
    Object.defineProperty(mockMediaDevices, 'enumerateDevices', {
      configurable: true,
      value: async () => [
        { deviceId: 'mock-a', label: CALL_PREVIEW_COPY[localeRef.current].mockMicA, kind: 'audioinput' },
        { deviceId: 'mock-b', label: CALL_PREVIEW_COPY[localeRef.current].mockMicB, kind: 'audioinput' },
      ],
    })
    Object.defineProperty(mockMediaDevices, 'getUserMedia', {
      configurable: true,
      value: async (options: { audio?: { deviceId?: { exact?: string } } }) => {
        const { outputDest } = runtime.ensureAudioGraph()
        const stream = outputDest.stream.clone()
        const track = stream.getAudioTracks()[0]
        if (track) {
          Object.defineProperty(track, 'getSettings', {
            configurable: true,
            value: () => ({ deviceId: options?.audio?.deviceId?.exact ?? 'mock-a' }),
          })
        }
        return stream
      },
    })

    const prevSpeechSynthesis = Object.getOwnPropertyDescriptor(window, 'speechSynthesis')
    const prevUtterance = Object.getOwnPropertyDescriptor(window, 'SpeechSynthesisUtterance')
    let speechEndTimer = 0
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: {
        getVoices: () => [{ lang: 'zh-CN', voiceURI: 'preview-demo' }],
        speak(utterance: SpeechSynthesisUtterance) {
          utterance.dispatchEvent(new Event('start'))
          speechEndTimer = window.setTimeout(() => utterance.dispatchEvent(new Event('end')), 4800)
        },
        cancel() { window.clearTimeout(speechEndTimer) },
      },
    })
    Object.defineProperty(window, 'SpeechSynthesisUtterance', {
      configurable: true,
      value: class {
        onstart?: () => void
        onend?: () => void
        dispatchEvent(event: Event) {
          if (event.type === 'start') this.onstart?.()
          else this.onend?.()
        }
      },
    })

    return () => {
      window.clearTimeout(speechEndTimer)
      removeClickSounds()
      window.fetch = previousFetch
      if (mediaDevices) {
        if (prevEnumerate) Object.defineProperty(mediaDevices, 'enumerateDevices', prevEnumerate)
        else delete (mediaDevices as Partial<MediaDevices>).enumerateDevices
        if (prevGetUserMedia) Object.defineProperty(mediaDevices, 'getUserMedia', prevGetUserMedia)
        else delete (mediaDevices as Partial<MediaDevices>).getUserMedia
      } else if (prevMediaDevices) {
        Object.defineProperty(navigator, 'mediaDevices', prevMediaDevices)
      }
      if (prevSpeechSynthesis) Object.defineProperty(window, 'speechSynthesis', prevSpeechSynthesis)
      if (prevUtterance) Object.defineProperty(window, 'SpeechSynthesisUtterance', prevUtterance)
      runtime.dispose()
    }
  }, [runtime, soundEffects, soundPack, soundVolume])

  useEffect(() => {
    void runtime.settings.set('soundEnabled', soundEnabled)
    void runtime.settings.set('voiceCallRingtone', voiceCallRingtone)
  }, [runtime, soundEnabled, voiceCallRingtone])

  const settingsSnapshot = useSyncExternalStore(
    listener => runtime.settings.subscribe(listener),
    () => runtime.settings.getSnapshot(),
    () => runtime.settings.getSnapshot(),
  )
  const callWrites = useMemo(() => getCallSettingsWrites(runtime.settings), [runtime.settings])
  const callWriteState = useSyncExternalStore(callWrites.subscribe, callWrites.getSnapshot, callWrites.getSnapshot)
  useEffect(() => () => { void callWrites.flush() }, [callWrites])
  const resolved = resolvedSettingsSnapshot(settingsSnapshot)
  const callEnabled = resolved.voiceCallEnabled
  const autoPlayEnabled = resolved.autoPlay
  const keepOnSwitch = resolved.voiceCallKeepOnSwitch
  const immersiveCall = callWriteState.patch.voiceCallImmersive ?? resolved.voiceCallImmersive
  const active = useSyncExternalStore(runtime.entry.subscribe, runtime.entry.getSnapshot, runtime.entry.getSnapshot)
  const activeCallId = useSyncExternalStore(runtime.entry.activeSession.subscribe, runtime.entry.activeSession.getSnapshot, runtime.entry.activeSession.getSnapshot)
  useEffect(() => {
    if (!ringing) return
    if (!callEnabled || active?.calling) {
      setRinging(false)
      return
    }
    const timer = setTimeout(() => setRinging(false), 30000)
    return () => clearTimeout(timer)
  }, [ringing, callEnabled, active?.calling])
  const avatarMode = callWriteState.patch.voiceCallAvatar ?? resolved.voiceCallAvatar
  const subscribeNoop = () => () => {}
  // Keep device and turn services stable when a preview control updates the event log.
  const partial = runtime.getPartial()
  const previewNodes = currentChat === SESSION_ID && partial ? [{ kind: 'assistant-step', anchorSeq: 1, data: { ...partial, status: 'running' } }] : []
  const chat = { timeline: { turnOrder: [], turns: new Map() }, nodes: { values: () => previewNodes } }
  const currentStatus = currentChat === SESSION_ID ? runtime.status : runtime.otherStatus

  const barProps = useMemo(() => ({
    entry: runtime.entry,
    sessionId: currentChat,
    captions: runtime.captions,
    playback: runtime.playback,
    t,
    settings: runtime.settings,
    useAccess: () => true,
    useSession: (select: (value: typeof runtime.status) => unknown) => select(currentStatus),
  }) as unknown as ComponentProps<typeof ReadingCaptionBar>, [runtime, currentChat, currentStatus, t])

  const observerProps = {
    sessionId: currentChat,
    observedTurns: { subscribe: subscribeNoop, getSnapshot: runtime.getObserved },
    audioFocus: unrestrictedAudioFocus,
    automaticReading: runtime.automaticReading,
    playback: runtime.playback,
    local: runtime.local,
    live: runtime.live,
    settings: runtime.settings,
    callSession: runtime.entry.activeSession,
    useSession: (select: (value: typeof runtime.status) => unknown) => select(currentStatus),
    useChat: (select: (value: typeof chat) => unknown) => select(chat),
  } as unknown as ComponentProps<typeof SessionPlaybackObserver>

  const overlayProps = useMemo(() => ({
    entry: runtime.entry,
    scope: runtime.settings,
    t,
    sessions: runtime.sessions,
    uiConversation: runtime.uiConversation,
    captions: runtime.captions,
    playback: runtime.playback,
    live: runtime.live,
    local: runtime.local,
    audioFocus: unrestrictedAudioFocus,
    soundEffects,
    automaticAudioFocus: unrestrictedAudioFocus,
    automaticReading: runtime.automaticReading,
    observedTurns: { subscribe: subscribeNoop, getSnapshot: runtime.getObserved },
    stopAllPlayback: runtime.stopAllPlayback,
    onSteer: runtime.onSteer,
    navigate: (id: string) => setCurrentChat(id),
    onOpenCallSettings,
    useSessionAccess: barProps.useAccess,
  }) as unknown as ComponentProps<typeof CallOverlay>, [runtime, t, onOpenCallSettings, soundEffects, barProps.useAccess])

  return <div className="preview-call-page">
    <section className="preview-call-card">
      <p className="preview-call-notice">{copy.notice}</p>
      <div className="preview-call-toggle-row">
        <div className="preview-call-toggle-copy">
          <div className="xmimo-tts-announcement-heading">
            <strong>{t('call.title')}</strong>
            <FieldInfo label={t('call.title')} text={t('call.hint')} />
          </div>
        </div>
        <Switch checked={callEnabled} label={t('call.title')} onChange={checked => { void runtime.settings.set('voiceCallEnabled', checked) }} />
      </div>

      <CallOverlay {...overlayProps} />
      {ringing && callEnabled && activeCallId === null && <IncomingWindow t={t} title={t('call.avatarWhale')} avatar={avatarMode}
        modelName={callWriteState.patch.voiceCallModel ?? resolved.voiceCallModel}
        call={{ callId: 'preview', sessionId: SESSION_ID, reason: copy.incomingReason, source: 'agent', expiresAt: Date.now() + 30000, status: 'ringing' }}
        soundEffects={soundEffects} soundEnabled={soundEnabled} tone={callWriteState.patch.voiceCallRingtone ?? resolved.voiceCallRingtone} captions={runtime.captions}
        answer={accept => {
          setRinging(false)
          if (accept) {
            setCurrentChat(SESSION_ID)
            runtime.entry.start(SESSION_ID, {
              connected: async () => {}, end: () => {},
              greet: () => {
                runtime.playback.activateSession(SESSION_ID)
                runtime.local.activateSession(SESSION_ID)
                runtime.local.playCompleted(SESSION_ID, 'preview-greeting', copy.greeting)
              },
            })
          }
        }} />}
      <div className="preview-call-controls">
        <Button variant="outline" size="sm" disabled={!active || active.calling || ringing} onClick={() => setRinging(true)}>{t('call.simulate')}</Button>
        <Button variant="primary" size="sm" onClick={() => runtime.talk()}>{copy.talk}</Button>
        <Button variant="outline" size="sm" onClick={() => { void runtime.binding.session.prompt([{ text: phraseRef.current }], 'queue') }}>{copy.reply}</Button>
        <input className="preview-call-input" aria-label={copy.phraseLabel} value={phrase} onChange={event => setPhrase(event.target.value)} />
        <Button variant="outline" size="sm" onClick={() => setUnavailable(value => !value)}>{unavailable ? copy.asrOff : copy.asrOn}</Button>
        <label className="preview-call-check">
          <input type="checkbox" checked={autoPlayEnabled} onChange={event => { void runtime.settings.set('autoPlay', event.target.checked) }} />
          <span>{copy.autoPlay}</span>
        </label>
        <label className="preview-call-check">
          <input type="checkbox" checked={keepOnSwitch} onChange={event => { void runtime.settings.set('voiceCallKeepOnSwitch', event.target.checked) }} />
          <span>{copy.keepOnSwitch}</span>
        </label>
        <label className="preview-call-check">
          <input type="checkbox" checked={immersiveCall} onChange={event => { callWrites.set('voiceCallImmersive', event.target.checked) }} />
          <span>{t('call.immersive')}</span>
        </label>
        <label className="preview-call-check">
          <input type="checkbox" checked={clickSoundsEnabled} onChange={event => setClickSoundsEnabled(event.target.checked)} />
          <span>{copy.clickSounds}</span>
        </label>
        <label className="preview-call-check">
          <input type="checkbox" checked={blankChat} onChange={event => setBlankChat(event.target.checked)} />
          <span>{copy.blankChat}</span>
        </label>
      </div>
      <div className="preview-call-controls">
        <SegmentedControl id="preview-call-chat-switch" label="Preview chat" value={currentChat}
          options={[{ value: SESSION_ID, label: copy.chatA }, { value: OTHER_SESSION_ID, label: copy.chatB }]}
          onChange={value => setCurrentChat(value)} />
      </div>

      <div className="preview-call-composer-shell" data-conversation-variant="main" data-conversation-session={currentChat}
        data-content-phase={currentStatus.blank ? 'hero' : 'active'}>
        <div data-conversation-scroll="">
          <div data-slot="conversation.session"><div data-chat-following-tail="" /></div>
          <div data-composer-seat="">
            <div data-slot="conversation.input.dock">
              <SessionPlaybackObserver {...observerProps} />
              <div data-slot-item=""><ReadingCaptionBar {...barProps} /></div>
            </div>
            <div className="preview-call-composer-box" data-composer-card="">
              <span className="preview-call-composer-placeholder">{activeCallId && activeCallId !== currentChat ? copy.composerLocked : currentStatus.blank ? copy.composerNew : copy.composerActive}</span>
              <div className="preview-call-composer-footer">
                <VoiceCallButton entry={runtime.entry} t={t} sessionId={currentChat} useAccess={barProps.useAccess} />
                <span>deepseek-flash · routing group High</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="preview-call-logs">
        <div className="preview-call-log-row">
          <span className="preview-call-log-label">{copy.events}</span>
          <div className="preview-call-log-chips">
            {events.length ? events.map((item, index) => <span key={index} className="preview-call-chip">{item}</span>)
              : <span className="preview-call-log-empty">{copy.emptyEvents}</span>}
          </div>
          {(events.length > 0 || cues.length > 0) ? <Button variant="ghost" size="sm" onClick={() => {
            setEvents([])
            setCues([])
          }}>{copy.clear}</Button> : null}
        </div>
        {cues.length > 0 ? <div className="preview-call-log-row">
          <span className="preview-call-log-label">{copy.cues}</span>
          <output className="preview-call-cues">{cues.join(' · ')}</output>
        </div> : null}
      </div>
    </section>

    <section className="preview-call-card">
      <div className="preview-call-gallery-head">
        <div>
          <h2>{copy.stageTitle}</h2>
          <p>{copy.stageHint}</p>
        </div>
        <div className="preview-call-gallery-controls">
          <SegmentedControl id="preview-call-avatar" label={t('call.avatar')} value={avatarMode}
            options={CALL_AVATARS.map(mode => ({ value: mode, label: t(AVATAR_LABELS[mode]) }))}
            onChange={next => { callWrites.set('voiceCallAvatar', next) }} />
          <label className="preview-call-slider">
            <span>{copy.micLevel}</span>
            <input type="range" min={0} max={1} step={.05} value={demoLevel} onChange={event => setDemoLevel(Number(event.target.value))} />
            <strong>{Math.round(demoLevel * 100)}%</strong>
          </label>
        </div>
      </div>

      <div className="preview-call-stage-grid">
        {STAGE_STATES.map(stageState => <div key={stageState} className="preview-call-stage-tile">
          {stageState === 'connecting'
            ? <CallLoadingStage avatarMode={avatarMode} />
            : avatarMode === 'whale'
              ? <CallStage state={stageState} captions={runtime.captions} readLevel={() => demoLevel} />
              : <Suspense fallback={<CallLoadingStage avatarMode={avatarMode} />}>
                <CallLive2dStage key={resolved.voiceCallModel} t={t} mode={avatarMode} modelName={resolved.voiceCallModel} state={stageState}
                  randomExpressions={callWriteState.patch.voiceCallRandomExpressions ?? resolved.voiceCallRandomExpressions} captions={runtime.captions} readLevel={() => demoLevel} />
              </Suspense>}
          <small>{copy.states[stageState]}</small>
        </div>)}
      </div>
    </section>
  </div>
}
