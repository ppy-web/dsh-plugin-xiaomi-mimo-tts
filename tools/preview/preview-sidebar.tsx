import { LuAudioLines, LuSettings2, LuVolume2, LuMessageSquare, LuPhone, LuCirclePlay, LuPackage, LuHistory, LuBookOpen, LuX } from 'react-icons/lu'
import type { IconType } from 'react-icons'
import type { PreviewCopy, PreviewView } from './preview-copy.js'
import pluginIcon from '../../assets/plugin-icons/avatar.webp'
import { TTS_VERSION } from '../../src/constants.js'
import { SOURCE_URL } from '../../src/client/settings/plugin-links.js'

const GROUPS: { label: 'speech' | 'plugin'; items: { view: PreviewView; icon: IconType }[] }[] = [
  { label: 'speech', items: [{ view: 'settings', icon: LuSettings2 }, { view: 'voice', icon: LuVolume2 }, { view: 'conversation', icon: LuMessageSquare }, { view: 'call', icon: LuPhone }] },
  { label: 'plugin', items: [{ view: 'demo', icon: LuCirclePlay }, { view: 'components', icon: LuPackage }, { view: 'releases', icon: LuHistory }, { view: 'manual', icon: LuBookOpen }] },
]

interface PreviewSidebarProps {
  showInHostSettings: boolean
  copy: PreviewCopy
  activeView: PreviewView
  onNavigate: () => void
  onClose?: () => void
}

export function PreviewSidebar({ copy, activeView, onNavigate, onClose, showInHostSettings }: PreviewSidebarProps) {
  return <div className="preview-sidebar-content">
    <div className="preview-workspace-brand">
      <img src={pluginIcon} alt="" width={36} height={36} />
      <div className="preview-sidebar-label"><strong>{copy.pages.workbench.title}</strong><span>{copy.workspace}</span></div>
      {onClose ? <button type="button" className="preview-icon-button" aria-label={copy.closeNavigation} onClick={onClose}><LuX /></button> : null}
    </div>
    <nav aria-label={copy.navigation} className="preview-navigation">
      <div className="preview-nav-group">
        <ul>
          <li>
            <a href="#workbench" title={copy.pages.workbench.title} aria-current={activeView === 'workbench' ? 'page' : undefined} onClick={onNavigate}>
              <LuAudioLines aria-hidden="true" /><span className="preview-sidebar-label">{copy.pages.workbench.title}</span>
            </a>
          </li>
        </ul>
      </div>
      {GROUPS.map(group => <div className="preview-nav-group" key={group.label}>
        <p className="preview-nav-group-label">{copy[group.label]}</p>
        <ul>
          {group.items.filter(({ view }) => view !== 'voice' || showInHostSettings).map(({ view, icon: Icon }) => <li key={view}>
            <a href={`#${view}`} onClick={onNavigate} aria-current={view === activeView ? 'page' : undefined} title={copy.pages[view].title}>
              <Icon aria-hidden="true" /><span className="preview-sidebar-label">{copy.pages[view].title}</span>
            </a>
          </li>)}
        </ul>
      </div>)}
    </nav>
    <div className="preview-sidebar-bottom">
      <a href={SOURCE_URL} className="preview-source-link" target="_blank" rel="noopener noreferrer" title={copy.source}><span className="preview-sidebar-label">{copy.source}</span><span className="preview-version">v{TTS_VERSION}</span></a>
      <p className="preview-sidebar-notice">{copy.notice}</p>
    </div>
  </div>
}
