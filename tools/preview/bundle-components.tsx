import { useState } from 'react'
import pluginIcon from '../../assets/plugin-icons/avatar.webp'
import qqbotIcon from '../../assets/plugin-icons/qqbot.webp'
import passportIcon from '../../assets/plugin-icons/passport.webp'
import { PersonaSettingsPreview } from './persona-settings-preview.js'
import { zh, en } from '../../src/client/localization.js'
import type { WhaleSettings } from '../../src/types/whale.js'
import type { PassportSettings } from '../../src/types/passport.js'
import type { PreviewComponentScope, PreviewSettingsScope } from './mock-settings.js'
import type { PreviewLocale } from './preview-copy.js'

const COPY = {
  zh: {
    heading: '包含的组件',
    count: (total: number, running: number) => `共 ${total} 个 · ${running} 运行中`,
    running: '运行中',
    stopped: '已关闭',
    toggle: (name: string) => `切换${name}组件`,
    ttsTitle: '音色工坊',
    ttsDescription: '给 DSH 换副百变好嗓子，支持 10+ 云端与本地语音引擎、流式朗读、多角色录音棚与多端联动。',
    qqbotTitle: 'QQ Bot 传声筒',
    qqbotDescription: '为当前 QQ 预设接入语音，也可在 QQ 用 /preset 选择可自定义人设的语音助手。',
  },
  en: {
    heading: 'Included components',
    count: (total: number, running: number) => `${total} total · ${running} running`,
    running: 'Running',
    stopped: 'Disabled',
    toggle: (name: string) => `Toggle ${name} component`,
    ttsTitle: 'Voice Studio',
    ttsDescription: 'Give DSH a versatile voice with 10+ cloud and local engines, streaming TTS, multi-role Recording Studio, and multi-platform integrations.',
    qqbotTitle: 'QQ Bot Megaphone',
    qqbotDescription: 'Add voice replies to the current QQ preset, or choose the customizable voice assistant with /preset in QQ.',
  },
} as const

export function BundleComponents({ locale, ttsScope, qqbotScope, passportScope, readOnly = false }: {
  locale: PreviewLocale
  ttsScope: PreviewSettingsScope
  qqbotScope: PreviewComponentScope<WhaleSettings>
  passportScope: PreviewComponentScope<PassportSettings>
  readOnly?: boolean
}) {
  const copy = COPY[locale]
  const [ttsEnabled, setTtsEnabled] = useState(true)
  const [qqbotEnabled, setQqbotEnabled] = useState(false)
  const [passportEnabled, setPassportEnabled] = useState(true)
  const components = [
    { id: 'xiaomi-mimo-tts', icon: pluginIcon, title: copy.ttsTitle, description: copy.ttsDescription, module: 'dsh-xiaomi-tts', enabled: ttsEnabled, setEnabled: setTtsEnabled },
    { id: 'speech-delivery-qqbot', icon: qqbotIcon, title: copy.qqbotTitle, description: copy.qqbotDescription, module: 'dsh-xiaomi-tts/qqbot', enabled: qqbotEnabled, setEnabled: setQqbotEnabled },
    { id: 'speech-delivery-passport', icon: passportIcon, title: (locale === 'zh' ? zh : en)['passport.title'], description: (locale === 'zh' ? zh : en)['passport.description'], module: 'dsh-xiaomi-tts/passport', enabled: passportEnabled, setEnabled: setPassportEnabled },
  ]

  return <section className="preview-bundle" aria-label={copy.heading} data-plugin-detail="dsh-xiaomi-tts">
    <header className="preview-bundle-heading">
      <h2>{copy.heading}</h2>
      <span>{copy.count(components.length, components.filter((item) => item.enabled).length)}</span>
    </header>
    <ul className="preview-bundle-list">
      {components.map((component) => <li className="preview-bundle-item" key={component.id}>
        <img src={component.icon} alt="" aria-hidden="true" />
        <div className="preview-bundle-copy">
          <strong>{component.title}</strong>
          <p>{component.description}</p>
          <code>{component.id}</code>
          <code>{component.module}</code>
          <a className="preview-component-config-link" href={component.id === 'xiaomi-mimo-tts' ? '#settings' : `#components-${component.id === 'speech-delivery-qqbot' ? 'qqbot' : 'passport'}`}>{locale === 'zh' ? '配置组件' : 'Configure'}</a>
        </div>
        <span className={`preview-bundle-status${component.enabled ? ' preview-bundle-status-running' : ''}`}>
          {component.enabled ? copy.running : copy.stopped}
        </span>
        <label className="preview-bundle-switch">
          <input
            type="checkbox"
            role="switch"
            checked={component.enabled}
            disabled={readOnly}
            aria-label={copy.toggle(component.title)}
            onChange={(event) => { component.setEnabled(event.target.checked) }}
          />
          <span aria-hidden="true" />
        </label>
      </li>)}
    </ul>
    <PersonaSettingsPreview locale={locale} ttsScope={ttsScope} qqbotScope={qqbotScope} passportScope={passportScope} readOnly={readOnly} />
  </section>
}
