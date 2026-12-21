export type PreviewLocale = 'zh' | 'en'
export const PREVIEW_PALETTES = ['vintage-paper', 'notebook', 'kodama-grove', 'ocean-breeze', 'amethyst-haze', 'original'] as const
export type PreviewPalette = typeof PREVIEW_PALETTES[number]
export type PreviewView = 'settings' | 'workbench' | 'voice' | 'conversation' | 'call' | 'demo' | 'components' | 'releases' | 'manual'
export const MANUAL_GUIDES = ['manual', 'xiaomi', 'doubao', 'fish', 'breeze', 'qqbot', 'passport'] as const
export type ManualGuideId = typeof MANUAL_GUIDES[number]
export const DEMO_VIDEOS = [
  { bvid: 'BV1TNxY6uE4Z', aid: '117528491722315', cid: '43173019788' },
  { bvid: 'BV1iWCHzEEr5', aid: '117762802387249', cid: '44343626295' },
] as const
export type DemoVideoId = typeof DEMO_VIDEOS[number]['bvid']

export interface DemoVideoCopy {
  title: string
  summary: string
}

export interface PreviewPageMeta {
  title: string
  description: string
}

export interface PreviewCopy {
  workspace: string
  skipContent: string
  navigation: string
  closeNavigation: string
  toggleNavigation: string
  speech: string
  plugin: string
  source: string
  watchOnBilibili: string
  language: string
  palette: string
  palettes: Record<PreviewPalette, string>
  lightTheme: string
  darkTheme: string
  dayMode: string
  notice: string
  stateSimulator: string
  keyStatusActual: string
  externalTakeover: string
  demoVideos: Record<DemoVideoId, DemoVideoCopy>
  pages: Record<PreviewView, PreviewPageMeta>
  manualGuides: Record<ManualGuideId, PreviewPageMeta>
}

export const PREVIEW_COPY: Record<PreviewLocale, PreviewCopy> = {
  zh: {
    skipContent: '跳至内容',
    workspace: '交互预览', navigation: '功能导航', closeNavigation: '关闭导航', toggleNavigation: '切换侧栏',
    speech: '语音体验', plugin: '插件与文档',
    source: '查看源码', watchOnBilibili: '在 B 站观看', language: '语言',
    palette: '配色', palettes: {
      'vintage-paper': '复古纸张', notebook: '素描笔记', 'kodama-grove': '苔绿林间',
      'ocean-breeze': '海风薄荷', 'amethyst-haze': '紫晶薄雾', original: '原始配色',
    },
    lightTheme: '切换浅色主题', darkTheme: '切换深色主题', dayMode: '浅色主题',
    notice: '仅用于预览，不会修改 DSH 设置。',
    stateSimulator: '状态模拟',
    keyStatusActual: '真实状态（按表单密钥）',
    externalTakeover: '模拟外部接管',
    demoVideos: {
      BV1TNxY6uE4Z: {
        title: '让DSH开口说话：DSH语音播报插件，接入小米MiMo和豆包TTS',
        summary: '快速演示 DSH 语音播报插件，展示小米 MiMo 与豆包 TTS 的接入与播报效果。',
      },
      BV1iWCHzEEr5: {
        title: '《开麦彩排》 · 六位嘉宾，一个话筒',
        summary: '七声部彩排实机演示：服务商切换、调音与流式朗读、实时字幕、交互音效及多角色录音棚。',
      },
    },
    pages: {
      settings: { title: '插件设置', description: '配置语音服务商、音色与音效，并在顶部切换密钥与宿主状态模拟。' },
      workbench: { title: '音色工坊', description: '在音色工坊配置音色、试听与音效。' },
      voice: { title: '语音朗读', description: '宿主设置中的快捷入口，调整音色、语速和自动朗读。' },
      conversation: { title: '对话效果', description: '在一段示例对话中体验消息朗读与播放控制。' },
      call: { title: '实时通话', description: '模拟双向语音通话、弹窗位置、形象切换与全部舞台状态。' },
      demo: { title: '演示视频', description: '浏览 B 站实机演示与功能介绍，了解插件的云端语音接入、流式朗读与多角色录音棚。' },
      components: { title: '包含的组件', description: '查看语音插件、QQ Bot 传声筒与 AI Passport 的组件列表。' },
      releases: { title: '版本说明', description: '从 GitHub Releases 拉取更新日志，按时间线浏览各版本改动、升级提醒与离线包。' },
      manual: { title: '用户手册', description: '了解各项配置与各服务商接入步骤，支持中英文切换。' },
    },
    manualGuides: {
      manual: { title: '用户手册', description: '了解各项配置与各服务商接入步骤，支持中英文切换。' },
      xiaomi: { title: '小米 MiMo 接入', description: '了解免费体验与使用限制，配置密钥、预置音色和自定义声音。' },
      doubao: { title: '豆包语音接入', description: '开通语音服务，配置密钥与音色，验证云端合成和实时朗读。' },
      fish: { title: 'Fish Audio 接入', description: '准备外网环境，创建密钥，配置免费或付费模型与自定义 Reference ID。' },
      breeze: { title: 'Breeze 接入', description: '准备外网环境，注册领取积分，配置密钥、音色与情感语气。' },
      qqbot: { title: 'QQBot 接入', description: '从机器人连接到语音消息，逐步完成 DSH 与 QQ 的联动。' },
      passport: { title: 'AI Passport 接入', description: '准备固件、配置宿主和设备，通过 Wi-Fi 与 DSH 语音对话。' },
    },
  },
  en: {
    skipContent: 'Skip to content',
    workspace: 'Interactive preview', navigation: 'Navigation', closeNavigation: 'Close navigation', toggleNavigation: 'Toggle sidebar',
    speech: 'Speech', plugin: 'Plugin & docs',
    source: 'View source', watchOnBilibili: 'Watch on Bilibili', language: 'Language',
    lightTheme: 'Switch to light theme', darkTheme: 'Switch to dark theme', dayMode: 'Light theme',
    palette: 'Color palette', palettes: {
      'vintage-paper': 'Vintage Paper', notebook: 'Notebook', 'kodama-grove': 'Kodama Grove',
      'ocean-breeze': 'Ocean Breeze', 'amethyst-haze': 'Amethyst Haze', original: 'Original',
    },
    notice: 'Preview only. Your DSH settings stay unchanged.',
    stateSimulator: 'State simulator',
    keyStatusActual: 'Actual (from form key)',
    externalTakeover: 'Simulate external takeover',
    demoVideos: {
      BV1TNxY6uE4Z: {
        title: 'Give DSH a Voice: Xiaomi MiMo & Doubao TTS Plugin',
        summary: 'A walkthrough of the DSH speech plugin featuring Xiaomi MiMo and Doubao TTS integration.',
      },
      BV1iWCHzEEr5: {
        title: 'Mic Check · Six guests, one mic',
        summary: 'Seven-voice rehearsal covering providers, tuning, streaming TTS, live captions, sound effects, and Recording Studio.',
      },
    },
    pages: {
      settings: { title: 'Plugin settings', description: 'Explore providers, voices, and sound effects, with optional key and host state simulation.' },
      workbench: { title: 'Voice Studio', description: 'Configure voices, previews, and sound effects in a dedicated studio.' },
      voice: { title: 'Voice reading', description: 'Quick voice, speed, and automatic reading controls from host settings.' },
      conversation: { title: 'Conversation', description: 'Try message reading and playback controls in a sample conversation.' },
      call: { title: 'Voice call', description: 'Simulate voice calls, window docking, avatar switching, and every stage state.' },
      demo: { title: 'Demo videos', description: 'Watch Bilibili walkthroughs covering cloud TTS setup, streaming speech, and the multi-role Recording Studio.' },
      components: { title: 'Included components', description: 'Explore the speech plugin, QQ Bot Megaphone, and AI Passport components.' },
      releases: { title: 'Release notes', description: 'Synced from GitHub Releases with full changelogs, upgrade notes, and offline tarballs.' },
      manual: { title: 'User manual', description: 'Guides to settings and every integration, available in Chinese and English.' },
    },
    manualGuides: {
      manual: { title: 'User manual', description: 'Guides to settings and every integration, available in Chinese and English.' },
      xiaomi: { title: 'Xiaomi MiMo setup', description: 'Review the free trial and limitations, then configure a key and voice.' },
      doubao: { title: 'Doubao voice setup', description: 'Enable the service, configure a key and voice, and verify cloud speech and streaming.' },
      fish: { title: 'Fish Audio setup', description: 'Prepare network access, create an API key, and configure models and custom Reference IDs.' },
      breeze: { title: 'Breeze setup', description: 'Prepare network access, register for credits, and configure a key, voice, and delivery.' },
      qqbot: { title: 'QQBot setup', description: 'Connect your bot, select its preset, and verify voice messages in QQ.' },
      passport: { title: 'AI Passport setup', description: 'Prepare firmware, configure the host and device, and talk to DSH over Wi-Fi.' },
    },
  },
}

const MANUAL_GUIDE_SET = new Set<string>(MANUAL_GUIDES)

/** Resolve old tutorial links as well as each document's section anchors. */
export function previewDocumentSectionId(hash: string): string | undefined {
  const value = hash.replace(/^#/, '')
  if (value === 'manual-qqbot') return 'qqbot-start'
  if (value === 'manual-doubao') return 'doubao-start'
  if (value === 'manual-xiaomi') return 'xiaomi-start'
  if (value === 'manual-fish') return 'fish-start'
  if (value === 'manual-breeze') return 'breeze-start'
  if (value === 'manual-passport') return 'passport-start'
  return /^(manual|qqbot|xiaomi|doubao|fish|breeze|passport)-/.test(value) ? value : undefined
}

export function previewManualGuideFromHash(hash: string): ManualGuideId {
  const sectionId = previewDocumentSectionId(hash)
  if (sectionId) {
    const prefix = sectionId.split('-')[0]
    if (prefix && MANUAL_GUIDE_SET.has(prefix)) return prefix as ManualGuideId
  }
  const value = hash.replace(/^#/, '')
  return MANUAL_GUIDE_SET.has(value) ? value as ManualGuideId : 'manual'
}

export function previewViewFromHash(hash: string): PreviewView {
  const value = hash.replace(/^#/, '')
  if (/^components-(desktop|qqbot|passport)$/.test(value)) return 'components'
  if (value === 'releases' || value.startsWith('releases-')) return 'releases'
  if (MANUAL_GUIDE_SET.has(value) || previewDocumentSectionId(hash)) return 'manual'
  return Object.hasOwn(PREVIEW_COPY.zh.pages, value) ? value as PreviewView : 'workbench'
}
