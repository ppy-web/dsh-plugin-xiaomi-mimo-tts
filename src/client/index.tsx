import type { Context } from '@deepseek-ai/cordis'
import type { ISessions } from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/remote'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { TTS_SETTINGS_NAMESPACE, resolveTtsSettings, ttsSelectionKey } from './shared.js'
import type { TtsSettings } from './shared.js'
import type { PassportSettings } from '../types/passport.js'
import type { WhaleSettings } from '../types/whale.js'
import { AutomaticReading } from './conversation/automatic-reading.js'
import { ObservedTurns } from './conversation/observed-turns.js'
import { ReadAloudAction } from './conversation/read-aloud.js'
import { SpeechToolAnnotation } from './conversation/speech-tool-annotation.js'
import { SessionPlaybackObserver } from './conversation/session-playback-observer.js'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { IncomingCall } from '../types/call-invitation.js'
import { IncomingOverlay } from './call/incoming-overlay.js'
import { SpeechFallbackToast } from './conversation/speech-fallback-toast.js'
import { CallOverlay } from './call/call-overlay.js'
import { connectCallPresence } from './call/call-presence.js'
import { voiceCallGreetingMessageId } from './call/call-greeting.js'
import { createNativeVoiceQuestionSource } from './call/native-voice-questions.js'
import { startCompletedReply } from './playback/read-aloud-playback.js'
import { CallEntry, VoiceCallButton } from './call/call-entry.js'
import { ReadingCaptionBar } from './conversation/reading-caption-bar.js'
import { NS, coreEn, coreZh } from './core-localization.js'
import type { Translate } from './localization.js'
import { LiveSpeechController, LocalSpeechController, PlaybackController } from './playback/index.js'
import { XiaomiMimoTtsPcmService } from './playback/pcm-play-service.js'
import { ReadingCaptions } from './playback/reading-captions.js'
import { registerBundleSettings } from './settings/bundle-settings.js'
import { observeSettingsSlice, resolvedSettingsSnapshot } from './settings/scope.js'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import { registerQqbotSpeechSettings } from './settings/qqbot-registration.js'
import { registerPassportSettings } from './settings/passport-registration.js'
import { apiKeyStatusStore, bindApiKeyStatus } from './settings/api-key-status-store.js'
import { activeEngineKey, engineStateStore, externalEngine } from './engine-state.js'
import { PluginDetailActions, PluginDetailBadge } from './settings/plugin-detail.js'
import { FeatureGuideController } from './settings/feature-guide.js'
import { FeatureGuideActivation, FeatureGuideOverlay } from './settings/feature-guide-overlay.js'
import { PluginAudioFocus, observePluginActivity } from './plugin-activity.js'
import { VoiceInputActivity } from './voice-input-activity.js'
import { HostReadAloudActivity } from './host-read-aloud-activity.js'
import { registerVoiceReadingNavIcon } from './settings/nav-icon.js'
import { observeHostSettingsEntry } from './settings/host-settings-entry.js'
import { openVoiceWorkbench, registerVoiceSettingsSidebar, VOICE_SETTINGS_PANEL_ID } from './settings/sidebar-action.js'
import { requestCallSettings } from './settings/open-call-settings.js'
import { lazyPanel } from './lazy-panel.js'
import type { VoiceReadingSectionInjected, VoiceReadingSectionProps } from './settings/voice-reading-section.js'
const VoiceReadingSection = lazyPanel<VoiceReadingSectionProps>(() => import('./settings/voice-reading-section.js').then(m => m.VoiceReadingSection))
import { createLazySoundEffects } from './sound-effects/lazy.js'
import { CORE_CLIENT_STYLES } from './style/core.js'
import { disposePersistentClientStyles, ensureClientStyle } from './style/inject.js'
import { AudioHistory } from './history/audio-history.js'
import { isArchiveMigrated } from './history/migration-flag.js'
import { TabAudioFocus } from './playback/tab-audio-focus.js'
import { SpeechActivity, isSpeechBusy } from './announcements/speech-activity.js'
import { AnnouncementManager } from './announcements/manager.js'
import { AnnouncementPlayback } from './announcements/playback.js'
import { DshPetCollector } from './announcements/dsh-pet.js'
import { QuestionTitleCollector } from './announcements/question-titles.js'
import { QuestionTitlePlayback } from './announcements/question-playback.js'
import { hostCollector } from './announcements/host-source.js'
import { observeApprovals } from './announcements/approvals.js'
import { observeJobs, type AnnouncementJobs } from './announcements/jobs.js'
import { observeSubagents } from './announcements/subagents.js'
export const inject = [ 'slots', 'locale', 'remote', 'configForms', 'pluginNavigation', 'layout', 'pluginChanges', 'sessions', 'uiConversation', 'uiSession']
function formatStartupError(error: unknown): string { return error instanceof Error ? error.message : String(error) }
function registerSlotContribution(
  ctx: Context,
  name: 'tool.call.annotation' | 'conversation.input.right' | 'conversation.input.dock' | 'conversation.chat.assistant-actions' | 'plugins.bundle.config' | 'plugins.row.config' | 'settings.section' | 'sidebar.panellist' | 'settings.section.icon' | 'plugins.bundle.activation' | 'plugins.detail.actions' | 'plugins.detail.badge' | 'shell.overlay',
  register: () => (() => void) | Iterable<() => void>,
): void {
  ctx.effect(() => {
    try {
      ctx.slots.inject(name, () => {
        try { return register() } catch (error) {
          ctx.logger.error(`dsh-xiaomi-tts: ${name} contribution disabled: ${formatStartupError(error)}`)
          return () => {}
        }
      })
    } catch (error) { ctx.logger.error(`dsh-xiaomi-tts: ${name} injection disabled: ${formatStartupError(error)}`) }
    return () => {}
  }, `xiaomi-mimo-tts: ${name}`)
}
export function apply(ctx: Context): void {
  console.info('[dsh-xiaomi-tts] client loaded')
  const locale = ctx.locale as unknown as {
    bind(namespace: string): Translate; register(namespace: string, dictionaries: Record<string, Record<string, string>>): () => void; subscribe(listener: () => void): () => void
    getSnapshot(): { revision: number }
  }
  const t = locale.bind(NS)
  const localeRevision = { subscribe: (listener: () => void) => locale.subscribe(listener), getSnapshot: () => locale.getSnapshot().revision }
  ctx.effect(() => locale.register(NS, { zh: coreZh, en: coreEn }), 'xiaomi-mimo-tts: dictionaries')
  const scope = ctx.configForms.get<TtsSettings>(TTS_SETTINGS_NAMESPACE)
  const focusOwner = new TabAudioFocus()
  const changes = ctx.pluginChanges.bundle('dsh-xiaomi-tts')
  const featureGuide = new FeatureGuideController(scope, changes)
  ctx.effect(() => {
    const off = bindApiKeyStatus(scope, changes)
    window.addEventListener('online', apiKeyStatusStore.invalidate)
    return () => {
      window.removeEventListener('online', apiKeyStatusStore.invalidate)
      off()
    }
  }, 'xiaomi-mimo-tts: API key status')
  const voiceInput = new VoiceInputActivity(document)
  const hostReadAloud = new HostReadAloudActivity(document)
  const tabAudioFocus = new PluginAudioFocus(focusOwner, changes)
  const audioFocus = new PluginAudioFocus(new PluginAudioFocus(tabAudioFocus, voiceInput), hostReadAloud)
  const lazySound = createLazySoundEffects(audioFocus.canPlay, tabAudioFocus.canPlay)
  const soundEffects = lazySound.controller
  const sessions = (ctx as unknown as { sessions: ISessions }).sessions
  const entry = new CallEntry(sessions)
  const automaticReading = new AutomaticReading()
  const isCallActive = () => automaticReading.getCall() !== null || entry.getActiveSessionId() !== null
  const selectSoundSettings = (snapshot: ReturnType<typeof scope.getSnapshot>) => {
    const resolved = resolvedSettingsSnapshot(snapshot)
    return { enabled: resolved.soundEnabled, volume: resolved.soundVolume, pack: resolved.soundPack, taskSounds: resolved.taskSounds, clickSounds: resolved.clickSounds }
  }
  const getSoundSettings = () => {
    const settings = selectSoundSettings(scope.getSnapshot())
    return isCallActive() ? { ...settings, taskSounds: false } : settings
  }
  ctx.effect(() => {
    const offRuntime = lazySound.start(ctx, getSoundSettings)
    const offSettings = observeSettingsSlice(scope, selectSoundSettings, lazySound.onSettings)
    const offTabAudio = tabAudioFocus.subscribe(() => { if (!tabAudioFocus.canPlay()) void soundEffects.dispose() })
    return () => {
      offRuntime()
      offSettings()
      offTabAudio()
    }
  }, 'xiaomi-mimo-tts: sound effects')
  ctx.effect(() => () => entry.dispose(), 'xiaomi-mimo-tts: active call')
  const history = new AudioHistory()
  ctx.effect(() => () => history.dispose(), 'xiaomi-mimo-tts: audio history')
  ctx.effect(() => {
    if (typeof indexedDB === 'undefined' || isArchiveMigrated()) return () => {}
    const check = () => { if (scope.getSnapshot().status === 'ready') {
      off()
      void history.ensureLoaded()
    } }
    const off = scope.subscribe(check)
    check()
    return off
  }, 'xiaomi-mimo-tts: archive migration')
  const captions = new ReadingCaptions()
  const playback = new PlaybackController(history, captions)
  const observedTurns = new ObservedTurns()
  ctx.effect(() => observedTurns.start(ctx, entry.activeSession), 'xiaomi-mimo-tts: automatic turn observation')
  const live = new LiveSpeechController(history, captions)
  const local = new LocalSpeechController(captions)
  const speechActivity = new SpeechActivity()
  speechActivity.register(() => isSpeechBusy(playback.getSnapshot().status), () => {
    playback.resetAutomaticPlayback()
    playback.interrupt()
  })
  speechActivity.register(live.isBusy, () => live.interrupt())
  speechActivity.register(local.isBusy, () => local.interrupt())
  let questionPlayback: QuestionTitlePlayback | undefined
  const pcmService = new XiaomiMimoTtsPcmService(ctx, scope, () => {
    questionPlayback?.stop()
    live.interrupt()
    local.interrupt()
    playback.interrupt()
  }, history, () => audioFocus.canPlay() && !isCallActive())
  const automaticAudioFocus = new PluginAudioFocus(audioFocus, pcmService.priorityActivity)
  questionPlayback = new QuestionTitlePlayback(speechActivity, () => resolveTtsSettings(scope.getSnapshot().value), pcmService.isBusy)
  ctx.effect(() => pcmService.priorityActivity.subscribe(() => {
    playback.resetAutomaticPlayback()
    if (pcmService.priorityActivity.getSnapshot()) automaticReading.interruptAutomatic()
  }), 'xiaomi-mimo-tts: important announcement focus')
  const hostChatSettings = ctx.configForms.get<{ foldedReplies?: 'all' | 'final' }>('ui-chat')
  const updateAutomaticReading = () => automaticReading.update(hostChatSettings.getSnapshot().value?.foldedReplies, () => {
    live.interrupt()
    local.interrupt()
    playback.interrupt()
  }, () => playback.resetAutomaticPlayback())
  updateAutomaticReading()
  ctx.effect(() => hostChatSettings.subscribe(updateAutomaticReading), 'xiaomi-mimo-tts: host reading preference')
  const questions = new QuestionTitleCollector()
  const announcements = new AnnouncementPlayback(pcmService, speechActivity, questionPlayback, () => resolveTtsSettings(scope.getSnapshot().value).importantAnnouncementsFirst)
  const collectors = new AnnouncementManager([
    new DshPetCollector(), questions,
    hostCollector(ctx, 'approvals', 'uiSession', (child, options) => observeApprovals( (child as unknown as { sessions: ISessions }).sessions, child.uiSession, t, options)),
    hostCollector(ctx, 'job-results', 'jobs', (child, options) => observeJobs((child as unknown as { sessions: ISessions }).sessions,
      (child as unknown as { jobs: AnnouncementJobs }).jobs, t, options)),
    hostCollector(ctx, 'subagent-results', 'sessions', (child, options) => observeSubagents( (child as unknown as { sessions: ISessions }).sessions, t, options)),
  ], announcements.play, announcements.stop)
  ctx.effect(() => {
    const select = (snapshot: ReturnType<typeof scope.getSnapshot>) => {
      const { announcementSources, autoPlay, linkedPlayback } = resolvedSettingsSnapshot(snapshot)
      return { ready: snapshot.status === 'ready', linkedPlayback, sources: autoPlay ? announcementSources : announcementSources.filter(source => source !== 'question-titles') }
    }
    const update = ({ ready, linkedPlayback, sources }: ReturnType<typeof select>) => {
      const calling = isCallActive()
      collectors.update(sources, ready && audioFocus.canPlay() && !calling)
      if (!ready || calling) {
        pcmService.stop()
        questionPlayback?.stop()
      }
      else if (!linkedPlayback) pcmService.stopExternal()
    }
    const offSettings = observeSettingsSlice(scope, select, update)
    const offFocus = audioFocus.subscribe(() => update(select(scope.getSnapshot())))
    const offCall = automaticReading.subscribe(() => update(select(scope.getSnapshot())))
    const offEntryCall = entry.activeSession.subscribe(() => update(select(scope.getSnapshot())))
    return () => {
      offSettings()
      offFocus()
      offCall()
      offEntryCall()
      collectors.dispose()
    }
  }, 'xiaomi-mimo-tts: announcement collectors')
  ctx.effect(() => {
    const off = audioFocus.subscribe(() => {
      playback.resetAutomaticPlayback()
      if (audioFocus.canPlay()) return
      live.interrupt()
      local.interrupt()
      playback.interrupt()
      pcmService.stop()
      questionPlayback?.stop()
      history.stopReplay()
      void soundEffects.dispose()
    })
    const deactivate = focusOwner.activate()
    return () => {
      deactivate()
      off()
    }
  }, 'xiaomi-mimo-tts: tab audio focus')
  ctx.effect(() => {
    voiceInput.start(soundEffects.playMicrophoneCue)
    return () => voiceInput.dispose()
  }, 'xiaomi-mimo-tts: voice input activity')
  ctx.effect(() => {
    const off = observeSettingsSlice(scope, snapshot => resolvedSettingsSnapshot(snapshot).avoidHostReadAloud, enabled => { hostReadAloud.setEnabled(enabled) })
    return () => {
      off()
      hostReadAloud.dispose()
    }
  }, 'xiaomi-mimo-tts: host read-aloud avoidance')
  let providerSelectionKey: string | null = null
  ctx.effect(() => observeSettingsSlice(scope, snapshot => {
    const settings = resolvedSettingsSnapshot(snapshot)
    const { requestTimeoutMs, maxPausedPcmBytes, maxTextLength } = settings
    return { key: ttsSelectionKey(settings), requestTimeoutMs, maxPausedPcmBytes, maxTextLength }
  }, ({ key }) => {
    if (providerSelectionKey !== null && providerSelectionKey !== key && !externalEngine()) {
      live.interrupt()
      playback.interrupt()
      local.interrupt()
      pcmService.stop()
      questionPlayback?.stop()
    }
    providerSelectionKey = key
    const settings = resolvedSettingsSnapshot(scope.getSnapshot())
    live.configure(settings)
    playback.configure(settings)
  }), 'xiaomi-mimo-tts: provider selection')
  const stopOptionalPcm = () => {
    pcmService.stop()
    questionPlayback?.stop()
    history.stopReplay()
  }
  live.setBeforePlayback(stopOptionalPcm)
  local.setBeforePlayback(stopOptionalPcm)
  playback.setBeforePlayback(stopOptionalPcm)
  live.setStateChangeListener((sessionId, messageId, status, error) => playback.updateLivePlayback(sessionId, messageId, status, 'live', error))
  local.setStateChangeListener((sessionId, messageId, status, error) => playback.updateLivePlayback(sessionId, messageId, status, 'system', error))
  const stopAllPlayback = () => {
    playback.resetAutomaticPlayback()
    live.interrupt()
    local.interrupt()
    playback.interrupt()
    pcmService.stop()
    questionPlayback?.stop()
    history.stopReplay()
  }
  ctx.effect(() => {
    let previous = activeEngineKey()
    const off = engineStateStore.subscribe(() => {
      const next = activeEngineKey()
      if (next !== previous) stopAllPlayback()
      previous = next
    })
    const stop = engineStateStore.start(apiKeyStatusStore.acceptHostStatuses)
    return () => {
      off()
      stop()
    }
  }, 'xiaomi-mimo-tts: speech engine state')
  ctx.effect(() => observePluginActivity(changes, stopAllPlayback), 'xiaomi-mimo-tts: plugin changes')
  ctx.effect(() => observeSettingsSlice(scope, snapshot => resolvedSettingsSnapshot(snapshot).voiceVolume, volume => {
    live.setVolume(volume)
    local.setVolume(volume)
    playback.setVolume(volume)
    pcmService.setVolume(volume)
    questionPlayback?.setVolume(volume)
  }), 'xiaomi-mimo-tts: voice volume')
  ctx.effect(() => observeSettingsSlice(scope, snapshot => resolvedSettingsSnapshot(snapshot).voiceRate, rate => {
    live.setVoiceRate(rate)
    local.setVoiceRate(rate)
    playback.setVoiceRate(rate)
  }), 'xiaomi-mimo-tts: voice rate')
  ctx.effect(() => observeSettingsSlice(scope, snapshot => {
    const { localVoiceURI, localVoiceEngine, mossBaseURL, mossVoice, requestTimeoutMs } = resolvedSettingsSnapshot(snapshot)
    return { localVoiceURI, localVoiceEngine, mossBaseURL, mossVoice, requestTimeoutMs }
  }, ({ localVoiceURI, localVoiceEngine, mossBaseURL, mossVoice, requestTimeoutMs }) => {
    local.setVoiceURI(localVoiceURI)
    local.setMossVoice(localVoiceEngine, mossBaseURL, mossVoice)
    local.setTimeoutMs(requestTimeoutMs)
  }), 'xiaomi-mimo-tts: local speech settings')
  ctx.effect(() => async () => {
    live.setBeforePlayback(null)
    local.setBeforePlayback(null)
    playback.setBeforePlayback(null)
    await pcmService.dispose()
    await questionPlayback?.dispose()
  }, 'xiaomi-mimo-tts: optional PCM service')
  ctx.effect(() => () => playback.dispose(), 'xiaomi-mimo-tts: playback')
  ctx.effect(() => () => live.dispose(), 'xiaomi-mimo-tts: live playback')
  ctx.effect(() => () => local.dispose(), 'xiaomi-mimo-tts: local playback')
  ctx.effect(() => {
    const offCore = ensureClientStyle('core', CORE_CLIENT_STYLES)
    return () => {
      offCore()
      disposePersistentClientStyles()
    }
  }, 'xiaomi-mimo-tts: styles')
  registerSlotContribution(ctx, 'settings.section.icon', () => observeHostSettingsEntry(scope, () => registerVoiceReadingNavIcon(ctx)))
  registerSlotContribution(ctx, 'tool.call.annotation', () => ctx.slots.register({
    name: 'tool.call.annotation', id: 'xiaomi-mimo-tts.receipt', order: 50, locale: NS,
  }, SpeechToolAnnotation))
  registerSlotContribution(ctx, 'conversation.input.dock', () => ctx.slots.register({
    name: 'conversation.input.dock', id: 'xiaomi-mimo-tts-session-playback-observer', order: 998,
    inject: (_sessionId: string) => ({ playback, live, local, settings: scope, audioFocus, automaticAudioFocus, questions, automaticReading, observedTurns, callSession: entry.activeSession }),
  }, SessionPlaybackObserver))
  registerSlotContribution(ctx, 'conversation.input.right', () => ctx.slots.register({
    name: 'conversation.input.right', id: 'xiaomi-mimo-tts-voice-call', order: 990, locale: NS, inject: () => ({ entry, t }),
  }, VoiceCallButton))
  // rc.3 public Web command contribution; no Host slash command or model turn.
  ctx.inject(['commandUi'] as never, client => {
    type CommandSession = { sessionId: SessionId }
    const commandUi = (client as unknown as { commandUi: { register(command: {
      name: string; available(session: CommandSession): boolean; ui: { kind: 'action'; run(session: CommandSession): void }
    }): () => void } }).commandUi
    const available = ({ sessionId }: CommandSession) => {
      const dock = entry.getSnapshot()
      if (scope.getSnapshot().value?.voiceCallEnabled !== true || dock?.sessionId !== sessionId) return false
      if (dock.calling) return true
      const snapshot = sessions.binding(sessionId)?.session.getSnapshot()
      if (snapshot?.openState !== 'open' || snapshot.removed || snapshot.subagent) return false
      let allowed = false
      const off = ctx.uiSession.whenAccess(sessionId, 'session/prompt', () => {
        allowed = true
        return () => {}
      })
      off()
      return allowed
    }
    client.effect(() => commandUi.register({ name: 'call', available, ui: { kind: 'action', run(session) {
      if (!available(session)) return
      const dock = entry.getSnapshot()
      if (dock?.calling) dock.close()
      else dock?.open()
    } } }), 'xiaomi-mimo-tts: Web call command')
  })
  const onCallSteer = (sessionId: string) => {
    const turn = observedTurns.getSnapshot().sessionId === sessionId ? observedTurns.getSnapshot().turn : null
    live.allowNextStep(sessionId, turn)
    local.allowNextStep(sessionId, turn)
    playback.rearmCallSteer(sessionId)
  }
  registerSlotContribution(ctx, 'conversation.input.dock', () => ctx.slots.register({
    name: 'conversation.input.dock', id: 'xiaomi-mimo-tts-reading-captions', order: 997, locale: NS, inject: (_sessionId: string) => ({
      captions, playback, settings: scope, t, entry,
    }),
  }, ReadingCaptionBar))
  registerSlotContribution(ctx, 'conversation.chat.assistant-actions', () => ctx.slots.register({
    name: 'conversation.chat.assistant-actions', id: 'xiaomi-mimo-tts', order: 20, locale: NS,
    inject: (_sessionId: string) => ({ playback, live, local, settings: scope, t, audioFocus, automaticAudioFocus, automaticReading, observedTurns, callSession: entry.activeSession }),
  }, ReadAloudAction))
  registerSlotContribution(ctx, 'plugins.detail.actions', () => ctx.slots.register({
    name: 'plugins.detail.actions', id: 'xiaomi-mimo-tts.manual', locale: NS,
    inject: () => ({ t, scope, onOpenWorkbench: () => ctx.layout.selectPanel(VOICE_SETTINGS_PANEL_ID as MainPanelId) }),
  }, PluginDetailActions))
  registerSlotContribution(ctx, 'plugins.detail.badge', () => ctx.slots.register({
    name: 'plugins.detail.badge', id: 'xiaomi-mimo-tts.key-status', locale: NS, inject: () => ({ t, scope, changes }),
  }, PluginDetailBadge))
  const settingsPageProps = { scope, t, localeRevision, controller: soundEffects, history, audioFocus, speechActivity, changes, maintenance: true, beforePreview: stopAllPlayback, beforeHistoryPlayback: stopAllPlayback,
    onOpenProviderSettings: (bundle: string) => ctx.pluginNavigation.openBundle(bundle),
    componentSettings: {
      qqbotScope: ctx.configForms.get<WhaleSettings>('speech-delivery-qqbot'), passportScope: ctx.configForms.get<PassportSettings>('speech-delivery-passport'),
      openPluginSettings: () => ctx.pluginNavigation.openBundle('dsh-xiaomi-tts'),
      openHostAsrSettings: () => ctx.pluginNavigation.openBundle('@deepseek-ai/dsh-experimental-voice-input-bundle'),
    },
    onWriteWithDsh: () => import('./studio/launch-director-session.js').then(({ buildStudioDirectorDraftInput, launchStudioDirectorSession }) =>
      launchStudioDirectorSession(ctx, { prompt: buildStudioDirectorDraftInput(t('studio.directorDraftGuide')) })),
  }
  registerSlotContribution(ctx, 'plugins.bundle.config', () => registerBundleSettings(ctx, {
    ...settingsPageProps, onSidebarChange: mounted => { if (mounted) ctx.layout.selectPanel(VOICE_SETTINGS_PANEL_ID as MainPanelId) },
  }))
  registerSlotContribution(ctx, 'plugins.row.config', () => [registerQqbotSpeechSettings(ctx, t, changes, localeRevision), registerPassportSettings(ctx, t, changes, localeRevision)])
  ctx.effect(featureGuide.start, 'xiaomi-mimo-tts: feature guide')
  const navigate = (sessionId: string) => {
    const workspace = ctx.get('uiWorkspace' as never) as { openSession(target: SessionId): void } | undefined
    if (workspace) workspace.openSession(sessionId as SessionId)
    else if (entry.getSnapshot()?.sessionId !== sessionId) throw new Error('workspace-unavailable')
  }
  const greet = (call: IncomingCall, text: string) => {
    if (!text.trim()) return
    if (call.delivery === 'notify' && !audioFocus.canPlay()) return
    playback.activateSession(call.sessionId)
    live.activateSession(call.sessionId)
    local.activateSession(call.sessionId)
    const settings = resolvedSettingsSnapshot(scope.getSnapshot())
    const status = apiKeyStatusStore.getSnapshot(settings.provider)
    startCompletedReply({
      sessionId: call.sessionId, messageId: voiceCallGreetingMessageId(call.callId), text, turn: undefined, settings,
      apiKeySupported: externalEngine() || status === 'recognized' ? true : status === 'missing' ? false : null,
      playback, live, local,
    }, false, text)
  }
  registerSlotContribution(ctx, 'shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay', id: 'xiaomi-mimo-tts-speech-fallback', locale: NS, inject: () => ({ local, t }),
  }, SpeechFallbackToast))
  registerSlotContribution(ctx, 'shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay', id: 'xiaomi-mimo-tts-active-call', locale: NS,
    inject: () => ({
      entry, scope, t, sessions, uiConversation: ctx.uiConversation, captions, playback, live, local,
      audioFocus, soundEffects, automaticAudioFocus, automaticReading, observedTurns, stopAllPlayback, onSteer: onCallSteer, navigate,
      onOpenCallSettings: () => {
        requestCallSettings(scope)
        openVoiceWorkbench(ctx, scope)
      },
      nativeQuestions: sessionId => createNativeVoiceQuestionSource(ctx, sessionId),
      pendingInteractions: ctx.uiSession.pendingInteractions,
      connectPresence: connectCallPresence,
      appendDraft: (binding, prompt) => ctx.get('conversation')?.input.requestDraftInitialization(binding, { prompt, whenDraftExists: 'append' }) ?? 'blocked',
      checkSubmission: async (sessionId, requestId) => {
        const result = await ctx.remote.session.state({ sessionId }, AbortSignal.timeout(5000))
        return result.ok && result.value.queue?.some(item => item.rpcId === requestId) === true
      },
    }),
  }, CallOverlay))
  registerSlotContribution(ctx, 'shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay', id: 'xiaomi-mimo-tts-incoming-call', locale: NS,
    inject: () => ({ entry, scope, t, captions, soundEffects, sessions, navigate, greet }),
  }, IncomingOverlay))
  registerSlotContribution(ctx, 'shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay', id: 'xiaomi-mimo-tts-feature-guide', locale: NS,
    inject: () => ({ t, scope, changes, localeRevision, guide: featureGuide, onOpenWorkbench: () => openVoiceWorkbench(ctx, scope) }),
  }, FeatureGuideOverlay))
  registerSlotContribution(ctx, 'plugins.bundle.activation', () => ctx.slots.register({
    name: 'plugins.bundle.activation', key: 'dsh-xiaomi-tts', locale: NS, inject: () => ({ guide: featureGuide }),
  }, FeatureGuideActivation))
  registerSlotContribution(ctx, 'sidebar.panellist', () => registerVoiceSettingsSidebar(ctx, settingsPageProps))
  registerSlotContribution(ctx, 'settings.section', () => observeHostSettingsEntry(scope, () => ctx.slots.register({
    name: 'settings.section', id: 'voice-reading', order: 20, label: () => t('settings.voiceReadingNav'),
    inject: (): VoiceReadingSectionInjected => ({ scope, t, localeRevision, changes, openPluginSettings: () => ctx.pluginNavigation.openBundle('dsh-xiaomi-tts') }),
  }, VoiceReadingSection)))
}
