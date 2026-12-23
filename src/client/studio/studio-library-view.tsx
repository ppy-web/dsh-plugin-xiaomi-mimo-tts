import { useMemo, useState, type ReactNode } from 'react'
import { WorkbenchInput } from '../settings/controls/workbench-input.js'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { LuChevronRight, LuClock, LuSearch } from 'react-icons/lu'
import type { StudioRole, StudioScript, StudioTask } from '../../types/studio.js'
import type { Translate } from '../localization.js'
import type { StudioScriptDraft } from './studio-workspace-store.js'
import { filterStudioLibrary, studioLibrary } from './studio-library.js'

interface LibraryProps {
  t: Translate
  roles: readonly StudioRole[]
  tasks: readonly StudioTask[]
  scripts: readonly StudioScript[]
  drafts: readonly StudioScriptDraft[]
  current: StudioScriptDraft
  busy: boolean
  actions: ReactNode
  selectScript(id: string): void
  openRoles(): void
  openTasks(taskId?: string): void
  providerName(role: StudioRole): string
}

export function StudioLibraryView({ t, roles, tasks, scripts, drafts, current, busy, actions, selectScript, openRoles, openTasks, providerName }: LibraryProps) {
  const [query, setQuery] = useState('')
  const rows = useMemo(() => studioLibrary(scripts, drafts, current, roles), [scripts, drafts, current, roles])
  const filtered = filterStudioLibrary(rows, query)
  const recent = [...tasks].sort((a, b) => b.updatedAt - a.updatedAt)
  const active = recent.filter(task => task.status === 'running' || task.status === 'queued' || task.status === 'paused')
  const enabled = roles.filter(role => role.enabled !== false)
  return <div className="xmimo-work-columns xmimo-library">
    <section className="xmimo-work-panel xmimo-library-main">
      <div className="xmimo-library-toolbar">
        <h2>{t('studio.library.scripts')}</h2>
        <div className="xmimo-studio-toolbar-group">{actions}</div>
      </div>
      <WorkbenchInput type="search" value={query} aria-label={t('studio.library.search')} placeholder={t('studio.library.search')}
        icon={<LuSearch size={15} aria-hidden="true" />} onChange={event => setQuery(event.currentTarget.value)} />
      {filtered.length === 0 && <p className="xmimo-work-note" role="status">{t(query ? 'studio.library.noResults' : 'studio.library.empty')}</p>}
      <ul className="xmimo-library-list" aria-label={t('studio.library.list')} tabIndex={filtered.length ? 0 : undefined}>
        {filtered.map(item => <li key={item.id}>
          <Button className="xmimo-library-script" disabled={busy} onClick={() => selectScript(item.id)}>
            <span className="xmimo-record-cover" aria-hidden="true" />
            <span className="xmimo-work-link-title">
              <span>{item.title || t('studio.scripts.untitled')}</span>
              {item.speakers.length > 0 && <small className="xmimo-library-speakers">
                {item.speakers.slice(0, 3).map(role => <span key={role.id}>
                  <i aria-hidden="true" style={{ backgroundColor: role.color }} />{role.name}
                </span>)}
                {item.speakers.length > 3 && ' +' + (item.speakers.length - 3)}
              </small>}
              {item.description && <small className="xmimo-library-desc">{item.description}</small>}
            </span>
            <span className="xmimo-library-meta">
              <span>{t(item.draft ? 'studio.scripts.draft' : item.sample ? 'studio.library.sample' : 'studio.library.saved')}</span>
              <small>{item.count !== null && item.count + ' ' + t('studio.splitBar.linesUnit') + ' · '}{item.characters.toLocaleString()} {t('studio.splitBar.charsUnit')}</small>
            </span>
            <LuChevronRight aria-hidden="true" size={16} />
          </Button>
        </li>)}
      </ul>
    </section>
    <div className="xmimo-work-stack">
      <section className="xmimo-work-panel xmimo-library-cast">
        <h2>{t('studio.tab.roles')}<Button size="sm" onClick={openRoles}>{t('studio.library.manage')}<LuChevronRight size={14} aria-hidden="true" /></Button></h2>
        {enabled.slice(0, 4).map(role => <div key={role.id} className="xmimo-library-role">
          <span className="xmimo-work-initial" aria-hidden="true">{Array.from(role.name)[0]}</span>
          <span className="xmimo-work-link-title">
            <span>{role.name}</span>
            <small>{[providerName(role), role.voiceDesignPrompt ? t('settings.voiceDesignPrompt') : role.voice].filter(Boolean).join(' · ')}</small>
          </span>
        </div>)}
        {!enabled.length && <p className="xmimo-work-note">{t('studio.library.noCast')}</p>}
      </section>
      <section className="xmimo-work-panel xmimo-library-tasks">
        <h2>{t('studio.tasks.active')}</h2>
        {!active.length && <p className="xmimo-work-note"><LuClock size={16} aria-hidden="true" />{t('studio.library.noTasks')}</p>}
        {active.slice(0, 3).map(task => <Button key={task.id} className="xmimo-work-link" onClick={() => openTasks(task.id)}>
          <span className="xmimo-work-link-title">
            <span>{task.title}</span>
            <small>{t(`studio.tasks.status.${task.status}`)} · {task.completedLines} / {task.totalLines}</small>
          </span>
          <LuChevronRight size={16} aria-hidden="true" />
        </Button>)}
        <Button variant="outline" onClick={() => openTasks()}>{t('studio.tab.tasks')}<LuChevronRight size={15} aria-hidden="true" /></Button>
      </section>
    </div>
  </div>
}
