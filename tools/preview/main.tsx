import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Live2dSettingsPage, Live2dWidget } from './live2d.js'
import { Menu, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { LuPanelLeft, LuChevronRight, LuPalette } from 'react-icons/lu'
import { BundleSettingsCard } from '../../src/client/settings/bundle-settings.js'
import { VoiceSettingsPage } from '../../src/client/settings/voice-settings-page.js'
import { DEFAULT_WHALE_SETTINGS } from '../../src/types/whale.js'
import { DEFAULT_PASSPORT_SETTINGS } from '../../src/types/passport.js'
import { componentScope } from './persona-settings-preview.js'
import { PluginDetailActions } from '../../src/client/settings/plugin-detail.js'
import { createSoundEffectsController } from '../../src/client/sound-effects/index.js'
import { CORE_CLIENT_STYLES } from '../../src/client/style/core.js'
import { WORKBENCH_CLIENT_STYLES } from '../../src/client/style/workbench.js'
import { HISTORY_CLIENT_STYLES } from '../../src/client/style/history-styles.js'
import { QQBOT_CLIENT_STYLES } from '../../src/client/style/qqbot-styles.js'
import { ensureClientStyle } from '../../src/client/style/inject.js'
import { en, zh } from '../../src/client/localization.js'
import type { LocaleKey, Translate } from '../../src/client/localization.js'
import pluginIcon from '../../assets/plugin-icons/avatar.webp'
import { installPreviewFetch, PreviewSettingsScope } from './mock-settings.js'
import { installPreviewHostIcons } from './host-icons.js'
import { UserManual } from './user-manual.js'
import { DocumentPage } from './document-page.js'
import { QQBOT_GUIDE } from './qqbot-guide.js'
import { DOUBAO_GUIDE } from './doubao-guide.js'
import { XIAOMI_GUIDE } from './xiaomi-guide.js'
import { BREEZE_GUIDE } from './breeze-guide.js'
import { PASSPORT_GUIDE } from './passport-guide.js'
import { BundleComponents } from './bundle-components.js'
import { FilterLab } from './filter-lab.js'
import { resolvedSettingsSnapshot, useSettingsSnapshot } from '../../src/client/settings/scope.js'
import { TTS_VERSION } from '../../src/shared.js'
import { ActivationGuide } from '../../src/client/settings/activation-guide.js'
import { AudioHistory, type AudioHistoryEntry } from '../../src/client/history/audio-history.js'
import { ConversationPreview } from './conversation-preview.js'
import { CallPreview } from './call-preview.js'
import { VoiceReadingPreview } from './voice-reading-preview.js'
import { bindApiKeyStatus } from '../../src/client/settings/api-key-status-store.js'
import { PluginDetailPreview, previewPluginChanges, PREVIEW_PLUGIN_SUBJECT } from './plugin-detail-preview.js'
import { PREVIEW_COPY, PREVIEW_PALETTES, previewDocumentSectionId, previewViewFromHash } from './preview-copy.js'
import type { PreviewLocale, PreviewPalette, PreviewView } from './preview-copy.js'
import { PreviewSidebar } from './preview-sidebar.js'
import { PreviewThemeToggle } from './preview-theme-toggle.js'
import { VoiceReadingSelect } from '../../src/client/settings/voice-reading-select.js'
import { PreviewExternalTakeover } from './mock-engine.js'
import { requestCallSettings } from '../../src/client/settings/open-call-settings.js'
import { enableStudioDemo } from '../../src/client/studio/studio-client-store.js'
import './preview.css'
import './preview-shell.css'
import './preview-palettes.css'

const scope = new PreviewSettingsScope()
function openPreviewCallSettings() {
  requestCallSettings(scope)
  window.location.hash = 'settings'
}
const qqbotScope = componentScope(DEFAULT_WHALE_SETTINGS)
const passportScope = componentScope(DEFAULT_PASSPORT_SETTINGS)
enableStudioDemo()
// Inject plugin styles into <head> before first render so there is zero FOUC or duplicate style injection.
const removePreviewStyles = [
  ensureClientStyle('core', CORE_CLIENT_STYLES),
  ensureClientStyle('workbench', WORKBENCH_CLIENT_STYLES),
  ensureClientStyle('history', HISTORY_CLIENT_STYLES),
  ensureClientStyle('qqbot', QQBOT_CLIENT_STYLES),
]
// Development-only takeover fixture; production activation belongs to the external Host plugin.
const externalTakeover = new PreviewExternalTakeover(scope, new URL(window.location.href).searchParams.get('external'))
// Native audio and download links bypass the preview fetch mock. Keep the preview files in memory
// so that both use real blob URLs and never request audio from the static site.
let previewClips: AudioHistoryEntry[] = []
const history = new AudioHistory({
  async load() { return previewClips },
  async replace(entries) { previewClips = [...entries] },
  close() { previewClips = [] },
})
const restorePreviewFetch = installPreviewFetch(scope, history, passportScope, () => {
  qqbotScope.reset()
  passportScope.reset()
})
const restorePreviewHostIcons = installPreviewHostIcons()
const unbindApiKeyStatus = bindApiKeyStatus(scope, previewPluginChanges)
const soundEffects = createSoundEffectsController()
const localeOptions = [
  { id: 'zh', label: '中文' }, { id: 'en', label: 'English' },
] as const
const DEMO_BVID = 'BV1iWCHzEEr5'
const DEMO_PLAYER_URL = `https://player.bilibili.com/player.html?isOutside=true&aid=117762802387249&bvid=${DEMO_BVID}&cid=44343626295&p=1&autoplay=0`

if (import.meta.hot) import.meta.hot.dispose(() => { for (const remove of removePreviewStyles) remove(); externalTakeover.dispose(); unbindApiKeyStatus(); restorePreviewFetch(); restorePreviewHostIcons(); void soundEffects.dispose(); void history.dispose() })

function translator(locale: PreviewLocale): Translate {
  const dictionary: Record<LocaleKey, string> = { zh, en }[locale]
  return (key) => dictionary[key]
}

function PreviewApp() {
  const [locale, setLocale] = useState<PreviewLocale>('zh')
  const [theme, setTheme] = useState<'light' | 'dark'>('light')
  const [palette, setPalette] = useState<PreviewPalette>('original')
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [activeView, setActiveView] = useState<PreviewView>(() => previewViewFromHash(window.location.hash))
  const [collapsed, setCollapsed] = useState(false)
  const [mobile, setMobile] = useState(() => window.matchMedia('(max-width: 1023px)').matches)
  const [navigationOpen, setNavigationOpen] = useState(false)
  const [activationOpen, setActivationOpen] = useState(false)
  const mainRef = useRef<HTMLElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const paletteButtonRef = useRef<HTMLButtonElement>(null)
  const t = useMemo(() => translator(locale), [locale])
  const copy = PREVIEW_COPY[locale]
  const page = copy.pages[activeView]
  const workbench = activeView === 'workbench'
  const drawer = mobile || workbench

  useEffect(() => {
    document.documentElement.lang = locale === 'zh' ? 'zh-CN' : locale
    document.documentElement.dataset.theme = theme
    document.documentElement.dataset.previewPalette = palette
    document.title = `${page.title} · ${t('settings.voiceSettingsNav')}`
  }, [locale, theme, palette, page.title, t])

  useEffect(() => {
    const navigate = (): void => {
      setActiveView(previewViewFromHash(window.location.hash))
      setNavigationOpen(false)
    }
    window.addEventListener('hashchange', navigate)
    return () => window.removeEventListener('hashchange', navigate)
  }, [])

  useEffect(() => { history.stopReplay() }, [activeView])

  useLayoutEffect(() => {
    if (previewDocumentSectionId(window.location.hash)) return
    const target = headingRef.current ?? mainRef.current
    target?.focus({ preventScroll: true })
  }, [activeView])

  useEffect(() => {
    const query = window.matchMedia('(max-width: 1023px)')
    const update = (): void => {
      setMobile(query.matches)
      if (!query.matches) setNavigationOpen(false)
    }
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])

  const openActivation = (): void => { setNavigationOpen(false); setActivationOpen(true) }
  const savedSettings = useSettingsSnapshot(scope)
  const openWorkbench = (): void => { window.location.hash = 'workbench' }
  const settingsPageProps = { scope, t, controller: soundEffects, history, maintenance: true,
    onSidebarChange: (mounted: boolean) => { window.location.hash = mounted ? 'workbench' : 'detail' },
    componentSettings: {
      qqbotScope, passportScope,
      openPluginSettings: () => { window.location.hash = 'components' },
      openHostAsrSettings: () => { window.location.hash = 'passport' },
    },
  }
  const sidebarProps = {
    voiceSettingsLabel: savedSettings.value?.showInSidebar ? t('settings.voiceSettingsNav') : undefined,
    showInHostSettings: savedSettings.value?.showInHostSettings !== false,
    copy, activeView,
    onNavigate: () => setNavigationOpen(false), onActivation: openActivation,
  }

  return <div className="preview-app" data-collapsed={collapsed && !drawer} data-workbench={workbench}>
    <a className="preview-skip-link" href="#preview-main" onClick={event => {
      event.preventDefault()
      const target = headingRef.current ?? mainRef.current
      target?.focus()
    }}>{copy.skipContent}</a>
    <aside className="preview-sidebar" id="preview-sidebar" hidden={drawer}>
      <PreviewSidebar {...sidebarProps} />
    </aside>
    <div className="preview-main-column">
      <header className="preview-topbar">
        <div className="preview-topbar-location">
          <button type="button" className="preview-icon-button" aria-label={copy.toggleNavigation}
            aria-expanded={drawer ? navigationOpen : !collapsed} aria-controls={drawer ? 'preview-mobile-navigation' : 'preview-sidebar'}
            onClick={() => drawer ? setNavigationOpen(open => !open) : setCollapsed(value => !value)}><LuPanelLeft aria-hidden="true" /></button>
          <nav aria-label={copy.workspace} className="preview-breadcrumb"><ol>
            <li className="preview-breadcrumb-root">{copy.workspace}</li><li className="preview-breadcrumb-root" aria-hidden="true"><LuChevronRight /></li>
            <li aria-current="page">{page.title}</li>
          </ol></nav>
        </div>
        <div className="preview-topbar-actions">
          <div className="preview-locale-select">
            <VoiceReadingSelect label={copy.language} value={locale} options={localeOptions} disabled={false} buttonVariant="outline"
              onSelect={id => setLocale(id as PreviewLocale)} />
          </div>
          <Menu open={paletteOpen} align="end" portal selectedId={palette}
            items={PREVIEW_PALETTES.map(id => ({ id, label: copy.palettes[id] }))}
            anchor={<button ref={paletteButtonRef} type="button" className="preview-icon-button" aria-label={copy.palette}
              title={`${copy.palette} · ${copy.palettes[palette]}`} aria-haspopup="menu" aria-expanded={paletteOpen}
              onClick={() => setPaletteOpen(open => !open)}><LuPalette aria-hidden="true" /></button>}
            onSelect={id => {
              paletteButtonRef.current?.focus({ preventScroll: true })
              setPaletteOpen(false)
              const selected = PREVIEW_PALETTES.find(option => option === id)
              if (selected) setPalette(selected)
            }} onClose={() => setPaletteOpen(false)} />
          <PreviewThemeToggle dark={theme === 'dark'} label={copy.dayMode} title={theme === 'light' ? copy.darkTheme : copy.lightTheme}
            onChange={dark => setTheme(dark ? 'dark' : 'light')} />
        </div>
      </header>
      <main key={activeView} ref={mainRef} className="preview-canvas" id="preview-main" tabIndex={-1}>
        <div className="preview-page">
          {activeView !== 'workbench' && activeView !== 'voice' ? <header className="preview-page-heading">
            <h1 ref={headingRef} tabIndex={-1}>{page.title}</h1><p>{page.description}</p>
          </header> : null}
          <div className="preview-page-body">
            {activeView === 'live2d' ? <Live2dSettingsPage locale={locale} /> : activeView === 'settings' ? <div className="preview-plugin-surface">
              <div className="preview-surface-heading"><img src={pluginIcon} alt="" width={36} height={36} /><div><strong>{t('settings.voiceSettingsNav')}</strong><span>dsh-xiaomi-tts</span></div><span className="preview-surface-version">v{TTS_VERSION}</span></div>
              <PluginDetailActions subject={PREVIEW_PLUGIN_SUBJECT} scope={scope} t={t} onOpenWorkbench={openWorkbench} />
              <BundleSettingsCard {...settingsPageProps} view="page" />
            </div>
              : activeView === 'workbench' ? <VoiceSettingsPage {...settingsPageProps} onOpenPluginSettings={() => { window.location.hash = 'detail' }} />
              : activeView === 'voice' ? <div className="preview-voice-surface"><VoiceReadingPreview scope={scope} t={t} onOpenPluginSettings={() => { window.location.hash = 'settings' }} /></div>
              : activeView === 'conversation' ? <ConversationPreview scope={scope} soundEffects={soundEffects} />
              : activeView === 'call' ? <CallPreview locale={locale} t={t} soundEffects={soundEffects} soundPreferences={resolvedSettingsSnapshot(savedSettings)} onOpenCallSettings={openPreviewCallSettings} />
              : activeView === 'detail' ? <PluginDetailPreview scope={scope} t={t} settingsProps={settingsPageProps} onOpenWorkbench={openWorkbench}
                externalTakeover={externalTakeover} externalTakeoverLabel={copy.externalTakeover} />
              : activeView === 'demo' ? <figure className="preview-demo">
                <iframe src={DEMO_PLAYER_URL} title={page.description} allowFullScreen />
                <figcaption><a href={`https://www.bilibili.com/video/${DEMO_BVID}/`} target="_blank" rel="noopener noreferrer">{copy.watchOnBilibili}</a></figcaption>
              </figure>
              : activeView === 'components' ? <BundleComponents locale={locale} ttsScope={scope} />
              : activeView === 'filter' ? <FilterLab locale={locale} />
              : activeView === 'qqbot' ? <DocumentPage key="qqbot" copy={QQBOT_GUIDE[locale]} />
              : activeView === 'doubao' ? <DocumentPage key="doubao" copy={DOUBAO_GUIDE[locale]} />
              : activeView === 'xiaomi' ? <DocumentPage key="xiaomi" copy={XIAOMI_GUIDE[locale]} />
              : activeView === 'breeze' ? <DocumentPage key="breeze" copy={BREEZE_GUIDE[locale]} />
              : activeView === 'passport' ? <DocumentPage key="passport" copy={PASSPORT_GUIDE[locale]} />
              : <UserManual locale={locale} />}
          </div>
        </div>
      </main>
    </div>
    {!workbench && activeView !== 'live2d' && activeView !== 'components' && activeView !== 'call' ? <Live2dWidget locale={locale} /> : null}
    {drawer && navigationOpen ? <Modal open headless title={copy.navigation} onClose={() => setNavigationOpen(false)} className="preview-mobile-sidebar">
      <div id="preview-mobile-navigation"><PreviewSidebar {...sidebarProps} onClose={() => setNavigationOpen(false)} /></div>
    </Modal> : null}
    {activationOpen ? <ActivationGuide packageName="dsh-xiaomi-tts" t={t} scope={scope} preview
      onOpenWorkbench={() => { window.location.hash = scope.getSnapshot().value?.showInSidebar ? 'workbench' : 'settings' }}
      onOpenDetails={() => { setActivationOpen(false); window.location.hash = 'settings' }} onDismiss={() => setActivationOpen(false)} /> : null}
  </div>
}

const rootElement = document.getElementById('root')
if (rootElement === null) throw new Error('Preview root element was not found')
createRoot(rootElement).render(<PreviewApp />)
