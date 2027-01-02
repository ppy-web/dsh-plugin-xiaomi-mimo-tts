import type { LocaleKey, Translate } from '../localization.js'
import type { TtsProvider } from '../../types/providers.js'
import { PAGE_LABELS, PREFERENCE_TABS, type WorkbenchPage } from './workbench-navigation.js'
export type SearchGroup = 'switches' | 'credentials' | 'mixer' | 'playback' | 'local' | 'preview' | 'providers' | 'calls' | 'callWindow' | 'host' | 'sources' | 'integrations' | 'api' | 'maintenance' | 'studio' | 'sound' | 'portraits' | 'history' | 'footer'
const GROUPS: Record<SearchGroup, readonly LocaleKey[]> = {
  switches: [], credentials: [], mixer: ['settings.detailedVoiceConfig'], playback: ['settings.detailedVoiceConfig'], local: ['settings.detailedVoiceConfig', 'workbench.voicePolicy'],
  preview: ['settings.previewTitle'], providers: ['settings.previewTitle', 'settings.provider'], host: ['settings.previewTitle', 'settings.hostIntegration'],
  calls: ['call.start', 'workbench.call'], callWindow: ['workbench.call', 'workbench.callStyle', 'workbench.callLook'],
  sources: ['settings.previewTitle', 'settings.broadcastAndIntegrationTitle', 'settings.announcementsTitle'], integrations: ['settings.previewTitle', 'settings.broadcastAndIntegrationTitle', 'settings.announcementsPlugins'],
  api: ['workbench.api'], maintenance: ['maintenance.title'], studio: ['studio.title'],
  sound: ['settings.soundEffectsTitle'], portraits: ['settings.personalizationTitle'], history: ['archive.title'], footer: [],
}
interface SearchEntry { group: SearchGroup; terms: readonly LocaleKey[]; aliases?: string }
const ENTRIES = {
  autoPlay: { group: 'switches', terms: ['settings.autoPlay', 'settings.autoPlayHint', 'settings.autoPlayOnLabel', 'settings.autoPlayOffLabel'], aliases: '自动朗读 autoplay' },
  soundEnabled: { group: 'switches', terms: ['settings.soundEffectsEnabled', 'settings.soundEffectsOnLabel', 'settings.soundEffectsOffLabel', 'settings.soundEffectsTurnOn', 'settings.soundEffectsTurnOff'] },
  provider: { group: 'switches', terms: ['settings.switchProvider', 'settings.provider'] },
  apiKey: { group: 'credentials', terms: ['settings.apiKey', 'settings.getApiKey'], aliases: '密钥 credential' }, model: { group: 'mixer', terms: ['settings.model', 'settings.doubaoV3Model', 'settings.breezeMultilingualModel', 'settings.breezeV26Model'], aliases: '豆包 3.0 doubao-seed-tts-3.0 s3-pro breeze-tts-2-multilingual breeze-tts-2.6 2.6' },
  voice: { group: 'mixer', terms: ['settings.voice'] }, externalVoice: { group: 'mixer', terms: ['settings.voiceReadingVoice'] },
  clonedVoice: { group: 'mixer', terms: ['settings.doubaoClonedVoiceLabel', 'settings.doubaoCloneHint'], aliases: '克隆 clone' },
  voiceDesign: { group: 'mixer', terms: ['settings.voiceDesignPrompt', 'settings.voiceDesignPromptHint'], aliases: '自定义音色 VoiceDesign' },
  instruction: { group: 'mixer', terms: ['settings.speechInstruction', 'settings.speechInstructionLimitations'] },
  voiceVolume: { group: 'playback', terms: ['settings.voiceVolume'], aliases: '朗读音量' },
  voiceRate: { group: 'playback', terms: ['settings.voiceRate', 'settings.voiceRateHint'], aliases: '速度 倍速 speed' },
  avatarStyle: { group: 'portraits', terms: ['settings.avatarStyle', 'settings.avatarStyleHint'], aliases: '头像 avatar' },
  readScope: { group: 'playback', terms: ['settings.readScope'], aliases: '文本过滤 精简' },
  localSpeechMode: { group: 'local', terms: ['settings.localSpeechMode', 'settings.localSpeechAuto', 'settings.localSpeechFirst', 'settings.localSpeechDisabled'] },
  browserVoice: { group: 'local', terms: ['settings.localVoice', 'settings.localVoiceEngineBrowser'], aliases: 'Edge 浏览器音色' },
  localEngine: { group: 'local', terms: ['settings.localVoiceEngine', 'settings.localVoiceEngineMoss'] },
  mossBaseURL: { group: 'local', terms: ['settings.mossBaseURL', 'settings.mossProbe', 'settings.mossCopyDeployHint'] }, mossVoice: { group: 'local', terms: ['settings.mossVoice'] },
  preview: { group: 'preview', terms: ['settings.previewText', 'settings.previewPlay', 'workbench.preview', 'workbench.replayPreview', 'settings.previewDownload'] },
  xiaomiEnabled: { group: 'providers', terms: ['settings.providerXiaomi'] }, doubaoEnabled: { group: 'providers', terms: ['settings.providerDoubao'], aliases: 'Doubao Seed' },
  fishEnabled: { group: 'providers', terms: ['settings.providerFish', 'settings.fishEnabled'], aliases: 'Fish Audio 鱼声' },
  breezeEnabled: { group: 'providers', terms: ['settings.breezeEnabled'] }, mossEnabled: { group: 'providers', terms: ['settings.mossProvider'] },
  'settings.acceptExternalProviders': { group: 'providers', terms: ['settings.acceptExternalProviders', 'settings.acceptExternalProvidersHint'] },
  'settings.audioResponse': { group: 'portraits', terms: ['settings.audioResponse', 'settings.audioResponseHint', 'settings.audioResponseEffects'], aliases: '响应球 Aura Field Siri Wave Line Siri Sheet' },
  'settings.readAloudWave': { group: 'portraits', terms: ['settings.readAloudWave', 'settings.readAloudWaveHint', 'settings.readAloudWaveEffects', 'settings.readAloudWaveDefault', 'settings.readAloudWaveStagger', 'settings.readAloudWaveDots', 'settings.readAloudWaveFlow'], aliases: '波形 音柱 点阵 声波 朗读 waveform wave' },
  'settings.readAloudWaveRainbow': { group: 'portraits', terms: ['settings.readAloudWaveRainbowLabel', 'settings.readAloudWaveRainbowHint'], aliases: '彩虹 波形 音柱 rainbow waveform' },
  'settings.readingCaptions': { group: 'portraits', terms: ['settings.readingCaptions', 'settings.readingCaptionsHint'], aliases: '字幕 captions subtitles' },
  'settings.savingReplay': { group: 'host', terms: ['settings.savingReplay', 'settings.savingReplayHint', 'settings.savingReplayOffHint'], aliases: '省流 节流重播 缓存 重播 费用 资料馆 复用 quota save-data cache replay' },
  'settings.voiceSynthesisService': { group: 'host', terms: ['settings.voiceSynthesisService', 'settings.voiceSynthesisServiceHint'], aliases: '宿主语音服务 tts' },
  'settings.voiceRecognitionService': { group: 'host', terms: ['settings.voiceRecognitionService', 'settings.voiceRecognitionServiceHint'], aliases: '语音识别 听写 asr speech recognition' },
  voiceCallEnabled: { group: 'calls', terms: ['call.switch', 'call.title'], aliases: '实时双向语音对话 电话 识别器 麦克风 asr microphone voice call' },
  voiceCallBargeIn: { group: 'calls', terms: ['call.bargeIn', 'call.bargeHint'] },
  voiceCallWaitForReply: { group: 'calls', terms: ['call.waitForReply', 'call.waitForReplyHint'] },
  voiceCallSensitivity: { group: 'calls', terms: ['call.sensitivity', 'call.recognizerHint'] },
  voiceCallPause: { group: 'calls', terms: ['call.pause'], aliases: '发送停顿 pause' },
  voiceCallRingtone: { group: 'calls', terms: ['call.ringtone', 'call.ringtoneHint'] },
  voiceCallAvatar: { group: 'callWindow', terms: ['call.avatar', 'call.avatarWhale', 'call.avatarLive2dBust', 'call.avatarLive2dFull', 'call.modelSelect'], aliases: 'Live2D 模型' },
  voiceCallRandomExpressions: { group: 'callWindow', terms: ['call.randomExpressions', 'call.randomExpressionsHint'], aliases: '自动表情 待机动作 idle expressions' },
  voiceCallCompanion: { group: 'callWindow', terms: ['call.companionMode', 'workbench.companionHint'], aliases: '桌面挂件 companion widget' },
  voiceCallImmersive: { group: 'callWindow', terms: ['call.immersive', 'workbench.immersiveHint'] },
  voiceCallKeepOnSwitch: { group: 'calls', terms: ['call.keepOnSwitch'], aliases: '切走 挂起 浮球 后台通话 floating orb exclusive' },
  voiceCallSmartPause: { group: 'calls', terms: ['call.smartPause'] },
  voiceCallShowHoldButton: { group: 'calls', terms: ['call.showHoldButton'], aliases: '长段口述 dictation' },
  voiceCallIncoming: { group: 'calls', terms: ['call.allowIncoming'], aliases: '主动来电 接听 incoming call' },
  voiceCallExternal: { group: 'calls', terms: ['call.allowExternal'], aliases: '外部来电 open api' },
  'settings.directorMode': { group: 'host', terms: ['settings.directorMode', 'settings.directorModeHint'], aliases: '导演 写剧本 director script' },
  'settings.avoidHostReadAloud': { group: 'host', terms: ['settings.avoidHostReadAloud', 'settings.avoidHostReadAloudHint'], aliases: '避让 宿主朗读 read aloud yield' },
  'settings.showInHostSettings': { group: 'host', terms: ['settings.showInHostSettings', 'settings.showInHostSettingsHint'] },
  'settings.showFeatureGuide': { group: 'host', terms: ['settings.showFeatureGuide', 'settings.showFeatureGuideHint'] },
  'settings.importantAnnouncementsFirst': { group: 'host', terms: ['settings.importantAnnouncementsFirst', 'settings.importantAnnouncementsFirstHint'] },
  'question-titles': { group: 'sources', terms: ['settings.announcementsQuestions', 'settings.announcementsQuestionsHint'] },
  approvals: { group: 'sources', terms: ['settings.announcementsApprovals', 'settings.announcementsApprovalsHint'] },
  'job-results': { group: 'sources', terms: ['settings.announcementsJobs', 'settings.announcementsJobsHint'] },
  'subagent-results': { group: 'sources', terms: ['settings.announcementsSubagents', 'settings.announcementsSubagentsHint'] },
  'dsh-meme': { group: 'integrations', terms: ['settings.memeIntegration', 'settings.memeIntegrationHint', 'settings.memeSettings'], aliases: 'dsh-meme QQ 表情包 图库 memes packs' },
  'dsh-pet': { group: 'integrations', terms: ['settings.announcementsPet', 'settings.announcementsPetHint'] },
  'dsh-whale-musume': { group: 'integrations', terms: ['settings.announcementsWhale', 'settings.announcementsWhaleHint'] },
  qqbot: { group: 'integrations', terms: ['settings.qqbotIntegration', 'settings.qqbotIntegrationHint', 'settings.qqbotComponent', 'workbench.qqSubtitle'], aliases: '记忆 人设 传声筒 桌面工具 安全开关 限制 persona memory restrict desktop tools' },
  passport: { group: 'integrations', terms: ['settings.passportIntegration', 'settings.passportIntegrationHint', 'settings.passportComponent', 'workbench.passportSubtitle'], aliases: '配对码 pairing AI Passport aipassport WhaleTalk 鲸语 小鲸鱼' },
  novel: { group: 'integrations', terms: ['settings.novelIntegration', 'settings.novelIntegrationHint'], aliases: 'dsh-novel 听书 audiobook' },
  'audio-reactive': { group: 'integrations', terms: ['settings.audioReactiveIntegration', 'settings.audioReactiveIntegrationHint'], aliases: 'dsh-audio-reactive 音频响应 频谱' },
  openApi: { group: 'api', terms: ['settings.openApiTitle', 'settings.openApiTokenLabel', 'settings.openApiHint', 'settings.openApiCapabilitiesTitle', 'settings.openApiCapStudioTitle', 'settings.openApiCapCallsTitle', 'settings.passportApiTitle', 'settings.passportApiHint'], aliases: 'openApiToken open-api openapi 开放接口 令牌 外部程序 http api /open-studio open-synthesize export-audio capabilities calls 多音色 多角色合成 录音棚接口 主动来电 agent 提示词 prompt 接口文档 passport 3101 3010 /api/synthesize 直出 独立端口' },
  studio: { group: 'studio', terms: ['studio.title', 'studio.subtitle', 'studio.enter'], aliases: '录音棚 剧情模式 广播剧 剧本 角色 导演 studio drama script cast' },
  soundScope: { group: 'sound', terms: ['settings.soundEffectsScope', 'settings.soundEffectsClickOnly', 'settings.soundEffectsTaskOnly'] },
  soundVolume: { group: 'sound', terms: ['settings.soundEffectsVolume'] }, soundPack: { group: 'sound', terms: ['settings.soundEffectsPack'] },
  soundPreview: { group: 'sound', terms: ['settings.soundEffectsPreviewLabel'] },
  holoCards: { group: 'portraits', terms: ['settings.holoCardsTitle', 'settings.holoCardsHint', 'settings.personalizationTitle'], aliases: '全息 闪卡 3D 反光 倾斜 holo foil tilt' },
  sidebar: { group: 'footer', terms: ['workbench.pin', 'settings.mountSidebar', 'settings.unmountSidebar', 'settings.sidebarPlacementHint'] },
  maintenance: { group: 'maintenance', terms: ['maintenance.title', 'maintenance.settingsTitle', 'maintenance.dataTitle', 'maintenance.compact', 'maintenance.reset', 'maintenance.clearData'], aliases: 'yaml yml 清理 重置 恢复默认 缓存 清除设置 一键清除 reset cleanup' },
  minimalMode: { group: 'footer', terms: ['settings.minimalMode', 'settings.defaultModeShort'] },
  history: { group: 'history', terms: ['archive.title', 'archive.subtitle', 'archive.enter'], aliases: '历史记录 音频历史 仓库 回放 下载 history archive library replay' },
} satisfies Record<string, SearchEntry>
export type SearchSetting = keyof typeof ENTRIES
type SearchContext = {
  provider: TtsProvider; externalName?: string | undefined; voiceDesign: boolean; doubaoClone: boolean; voiceCallEnabled?: boolean; soundEnabled: boolean; mossEnabled: boolean; mossSelected: boolean; maintenance: boolean; minimal?: boolean; hasArchive?: boolean
}
const PAGE_TERMS: Partial<Record<WorkbenchPage, LocaleKey[]>> = {
  overview: ['workbench.quick', 'workbench.current', 'workbench.recent', 'workbench.cards'],
  call: ['workbench.callLook', 'workbench.callStyle', 'workbench.callBehavior', 'call.avatar', 'call.modelSelect', 'call.randomExpressions', 'call.immersive', 'call.companionMode', 'workbench.microphone', 'workbench.incoming'],
  providers: ['settings.manageProviders', 'workbench.voicePolicy', 'workbench.cloudVoice', 'workbench.externalVoice', 'workbench.localVoice'],
  connections: ['workbench.connectionTab', 'workbench.channels', 'workbench.host'],
  api: ['settings.openApiTokenLabel', 'settings.passportApiTitle'],
  settings: ['workbench.help', 'workbench.helpGuide', 'workbench.guide', 'workbench.new', 'workbench.about', 'detail.manual', 'settings.pluginDetails', 'settings.voiceReadingSource'],
}
const PAGES = Object.keys(PAGE_LABELS) as WorkbenchPage[]
const ROWS = Object.entries(ENTRIES) as [SearchSetting, SearchEntry][]
const PROVIDER_LABELS = { xiaomi: 'settings.providerXiaomi', doubao: 'settings.providerDoubao', fish: 'settings.providerFish', breeze: 'settings.providerBreeze' } as const
const normalize = (text: string): string => text.normalize('NFKC').toLowerCase()
type Prerequisite = { message: LocaleKey; controls: readonly SearchSetting[] }
const SOUND: Prerequisite = { message: 'settings.searchEnableSound', controls: ['soundEnabled'] }
const MOSS_ENABLE: Prerequisite = { message: 'settings.searchEnableMoss', controls: ['mossEnabled'] }
const MOSS_SELECT: Prerequisite = { message: 'settings.searchSelectMoss', controls: ['localEngine'] }
const BROWSER_SELECT: Prerequisite = { message: 'settings.searchSelectBrowser', controls: ['localEngine'] }
const DESIGN_MODEL: Prerequisite = { message: 'settings.searchSelectVoiceDesign', controls: ['model'] }
const CLONE_MODEL: Prerequisite = { message: 'settings.searchSelectClone', controls: ['model'] }
const CALL_ENABLE: Prerequisite = { message: 'call.searchEnable', controls: ['voiceCallEnabled'] }
export function searchSettings(query: string, t: Translate, context: SearchContext) {
  const tokens = normalize(query).trim().split(/\s+/u).filter(Boolean); if (tokens.length === 0) return null; const visible = new Set<SearchSetting>(); const groups = new Set<SearchGroup>()
  const unavailable: { id: SearchSetting; label: string; message: LocaleKey }[] = []; const show = (id: SearchSetting): void => { visible.add(id); groups.add(ENTRIES[id].group) }
  const { provider, externalName, voiceDesign, doubaoClone, soundEnabled, mossEnabled, mossSelected } = context; const providerName = externalName ?? t(PROVIDER_LABELS[provider])
  for (const [id, entry] of ROWS) {
    if (id === 'maintenance' && !context.maintenance || id === 'history' && context.hasArchive === false) continue
    if (id === 'holoCards' && context.minimal) continue
    if (id === 'voice' && (externalName || (provider === 'xiaomi' && voiceDesign) || (provider === 'doubao' && doubaoClone))) continue; if (id === 'externalVoice' && !externalName) continue
    if (id === 'clonedVoice' && (externalName || provider !== 'doubao')) continue; if (id === 'voiceDesign' && (externalName || provider !== 'xiaomi')) continue
    if (id === 'instruction' && !externalName && ((provider === 'doubao' && doubaoClone) || provider === 'fish')) continue
    const ownTerms = normalize([ ...entry.terms.map(t), entry.aliases, ...((id === 'provider' || id === 'apiKey') ? [providerName] : [])].join(' '))
    const haystack = `${ownTerms} ${normalize(GROUPS[entry.group].map(t).join(' '))}`; if (!tokens.every(token => haystack.includes(token))) continue
    let prerequisite: Prerequisite | null = null
    if (entry.group === 'calls' && id !== 'voiceCallEnabled' && !context.voiceCallEnabled) prerequisite = CALL_ENABLE
    else if (entry.group === 'sound' && !soundEnabled) prerequisite = SOUND
    else if (id === 'localEngine' && !mossEnabled) prerequisite = MOSS_ENABLE
    else if (id === 'mossBaseURL' || id === 'mossVoice') prerequisite = !mossEnabled ? MOSS_ENABLE : !mossSelected ? MOSS_SELECT : null
    else if (id === 'browserVoice' && mossSelected) prerequisite = BROWSER_SELECT
    else if (id === 'voiceDesign' && !voiceDesign) prerequisite = DESIGN_MODEL; else if (id === 'clonedVoice' && !doubaoClone) prerequisite = CLONE_MODEL
    if (prerequisite) {
      if (entry.group !== 'sound' && !tokens.some(token => ownTerms.includes(token))) continue; unavailable.push({ id, label: t(entry.terms[0]!), message: prerequisite.message })
      prerequisite.controls.forEach(show)
    } else { show(id); if (id === 'mossVoice') show('mossBaseURL') }
  }
  const matches = (key: LocaleKey) => tokens.every(token => normalize(t(key)).includes(token))
  const prefsTab = PREFERENCE_TABS.find(tab => [tab.label, ...tab.terms].some(matches))?.value
  const pages = PAGES.filter(page => {
    if (page === 'archive' && context.hasArchive === false) return false
    if (page === 'appearance' && prefsTab) return true
    return [PAGE_LABELS[page], ...PAGE_TERMS[page] ?? []].some(matches)
  })
  return { visible, groups, unavailable, pages, prefsTab }
}
export type SettingsSearchResult = ReturnType<typeof searchSettings>
