import { useEffect, useState } from 'react'
import type { WhaleSettings } from '../../src/types/whale.js'
import type { PassportSettings } from '../../src/types/passport.js'
import { QqbotSpeechSettings } from '../../src/client/settings/qqbot-settings.js'
import { en, zh, type Translate } from '../../src/client/localization.js'
import type { PreviewComponentScope, PreviewSettingsScope } from './mock-settings.js'
import type { PreviewLocale } from './preview-copy.js'
import { PassportSettingsPage } from '../../src/client/settings/passport-settings.js'
import qqbotIcon from '../../assets/plugin-icons/qqbot.webp'
import passportIcon from '../../assets/plugin-icons/passport.webp'
import { IDLE_PLUGIN_CHANGES } from '../../src/client/plugin-activity.js'

const COMPONENTS = ['qqbot', 'passport'] as const
type Component = typeof COMPONENTS[number]
function componentFromHash(): Component {
  const id = window.location.hash.replace('#components-', '')
  return COMPONENTS.includes(id as Component) ? id as Component : 'qqbot'
}

export function PersonaSettingsPreview({ locale, ttsScope, qqbotScope, passportScope, readOnly = false }: {
  locale: PreviewLocale
  ttsScope: PreviewSettingsScope
  qqbotScope: PreviewComponentScope<WhaleSettings>
  passportScope: PreviewComponentScope<PassportSettings>
  readOnly?: boolean
}) {
  const [selected, setSelected] = useState<Component>(componentFromHash)
  const t: Translate = key => (locale === 'zh' ? zh : en)[key]
  useEffect(() => {
    for (const scope of [qqbotScope, passportScope, ttsScope]) scope.setWritable(!readOnly)
  }, [readOnly, qqbotScope, passportScope, ttsScope])
  useEffect(() => {
    const navigate = (): void => {
      if (!window.location.hash.startsWith('#components-')) return
      setSelected(componentFromHash())
      requestAnimationFrame(() => document.getElementById('preview-component-settings')?.scrollIntoView({ block: 'start' }))
    }
    navigate()
    window.addEventListener('hashchange', navigate)
    return () => window.removeEventListener('hashchange', navigate)
  }, [])
  const labels = { qqbot: locale === 'zh' ? 'QQ Bot 传声筒' : 'QQ Bot Megaphone', passport: t('passport.title') }
  const icons = { qqbot: qqbotIcon, passport: passportIcon }
  const select = (component: Component): void => { setSelected(component); window.location.hash = `components-${component}` }
  return <section className="preview-component-settings" id="preview-component-settings" aria-label={locale === 'zh' ? '组件配置' : 'Component settings'}>
    <header><h2>{locale === 'zh' ? '组件配置' : 'Component settings'}</h2>
      <p>{locale === 'zh' ? '选择组件查看独立配置。保存仅用于演示，不会启用服务或连接真实设备。' : 'Choose a component to explore its settings. Saving only updates demo data; it does not start services or connect a device.'}</p>
    </header>
    <div className="preview-component-tabs" role="tablist" aria-label={locale === 'zh' ? '选择组件' : 'Choose a component'}>
      {COMPONENTS.map(component => <button type="button" role="tab" id={`preview-tab-${component}`} key={component}
        aria-selected={selected === component} aria-controls={`preview-panel-${component}`} tabIndex={selected === component ? 0 : -1}
        onClick={() => select(component)} onKeyDown={event => {
          const index = COMPONENTS.indexOf(component)
          const next = event.key === 'ArrowRight' ? COMPONENTS[(index + 1) % COMPONENTS.length]
            : event.key === 'ArrowLeft' ? COMPONENTS[(index + COMPONENTS.length - 1) % COMPONENTS.length]
            : event.key === 'Home' ? COMPONENTS[0] : event.key === 'End' ? COMPONENTS[COMPONENTS.length - 1] : undefined
          if (!next) return
          event.preventDefault(); select(next); document.getElementById(`preview-tab-${next}`)?.focus()
        }}><img src={icons[component]} alt="" width={28} height={28} /><span>{labels[component]}</span></button>)}
    </div>
    <div className="preview-component-panel" role="tabpanel" id="preview-panel-qqbot" aria-labelledby="preview-tab-qqbot" hidden={selected !== 'qqbot'}>
      <QqbotSpeechSettings view="page" scope={ttsScope} personaScope={qqbotScope} t={t} />
    </div>
    <div className="preview-component-panel" role="tabpanel" id="preview-panel-passport" aria-labelledby="preview-tab-passport" hidden={selected !== 'passport'}>
      <PassportSettingsPage view="page" scope={passportScope} ttsScope={ttsScope} t={t} guideHref="#passport" openHostAsrSettings={() => { window.location.hash = 'passport' }} tokenConfigured={IDLE_PLUGIN_CHANGES}
        presets={[{ id: 'standard', name: locale === 'zh' ? '通用助手' : 'General assistant' }]}
        connectionStatus={{ configured: false, listening: false, connected: false, servicesReady: true, recognitionReady: true,
          recognitionChoices: [{ id: 'deepseek-asr', name: 'DeepSeek', configured: true }, { id: 'sensevoice', name: 'SenseVoice', configured: true }, { id: 'xiaomi-mimo-tts-asr', name: 'Xiaomi MiMo ASR', configured: true }, { id: 'xiaomi-mimo-tts-doubao-asr', name: 'Doubao real-time ASR', configured: true }],
          host: '127.0.0.1', port: 3101, addresses: [{ name: locale === 'zh' ? '演示电脑' : 'Demo computer', address: '192.168.1.10' }] }} />
    </div>
  </section>
}
