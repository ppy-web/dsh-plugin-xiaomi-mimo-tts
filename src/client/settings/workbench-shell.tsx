import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Button, Menu, SegmentedControl, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import {
  LuArchive, LuAudioLines, LuBookOpen, LuEllipsis, LuLayoutGrid, LuLink, LuPhone,
  LuSearch, LuServerCog, LuSlidersHorizontal, LuSquareChartGantt, LuVolume2, LuX,
} from 'react-icons/lu'
import { TTS_HISTORY_EMPTY_ASSET_ROUTE, TTS_WORKBENCH_ART } from '../shared.js'
import { hostRoute } from '../host-route.js'
import type { Translate } from '../localization.js'
import { SettingsSearchInput } from './settings-search-input.js'
import { QqGroupAction, SourceAction } from './voice-reading-links.js'
import {
  MOBILE_NAVIGATION_QUERY, MOBILE_PRIMARY, mobileMoreSections, PAGE_DESCRIPTIONS, SECTION_LABELS,
  WORKBENCH_GROUPS, WORKBENCH_UTILITIES, workbenchSection, workbenchSections,
  type WorkbenchNavigate, type WorkbenchPage, type WorkbenchSection,
} from './workbench-navigation.js'

const SECTION_ICONS = {
  overview: LuLayoutGrid, voices: LuAudioLines, providers: LuServerCog, playback: LuVolume2, call: LuPhone, studio: LuSquareChartGantt,
  connections: LuLink, archive: LuArchive, appearance: LuSlidersHorizontal, settings: LuBookOpen,
}

interface ShellProps {
  t: Translate
  standalone: boolean
  minimal: boolean
  page: WorkbenchPage
  navigate: WorkbenchNavigate
  hasArchive: boolean
  query: string
  onQueryChange(query: string): void
  children: ReactNode
  footer?: ReactNode
}

function artworkImage([day, night]: readonly [string, string]) {
  return `light-dark(url("${hostRoute(day)}"), url("${hostRoute(night)}"))`
}

function WorkbenchBrand({ t }: { t: Translate }) {
  return <div className="xmimo-work-brand">
    <img src={hostRoute(TTS_HISTORY_EMPTY_ASSET_ROUTE)} width={42} height={42} alt="" />
    <div><strong>{t('settings.voiceSettingsNav')}</strong><small>DSH · Voice Studio</small></div>
  </div>
}

function useMobileNavigation() {
  const [mobile, setMobile] = useState(() => window.matchMedia(MOBILE_NAVIGATION_QUERY).matches)
  useLayoutEffect(() => {
    const query = window.matchMedia(MOBILE_NAVIGATION_QUERY)
    const update = () => setMobile(query.matches)
    update()
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  return mobile
}

function MobileNavigation({ t, sections, active, navigate }: {
  t: Translate; sections: readonly WorkbenchSection[]; active: WorkbenchSection; navigate: WorkbenchNavigate
}) {
  const [open, setOpen] = useState(false)
  const more = mobileMoreSections(sections)
  const primaryIndex = MOBILE_PRIMARY.findIndex(([id]) => id === active)
  const index = open || primaryIndex < 0 ? MOBILE_PRIMARY.length : primaryIndex
  return <nav className="xmimo-work-bottom" aria-label={t('workbench.nav')}
    style={{ '--nav-count': MOBILE_PRIMARY.length + 1, '--nav-index': index } as CSSProperties}>
    <span className="xmimo-work-track" aria-hidden="true">
      <span className="xmimo-work-indicator"><span key={index} /></span>
    </span>
    {MOBILE_PRIMARY.map(([id, label], slot) => {
      const Icon = SECTION_ICONS[id]
      return <Button key={id} className="xmimo-work-nav-item" data-current={index === slot}
        aria-current={active === id ? 'page' : undefined} onClick={() => navigate(id)}>
        <Icon size={20} aria-hidden="true" /><span>{t(label)}</span>
      </Button>
    })}
    <Menu open={open} onClose={() => setOpen(false)} portal autoFocus side="top" align="end"
      className="xmimo-work-more" selectedId={active}
      items={more.map(id => {
        const Icon = SECTION_ICONS[id]
        return { id, label: t(SECTION_LABELS[id]), icon: <Icon size={16} aria-hidden="true" /> }
      })}
      onSelect={id => {
        setOpen(false)
        const section = more.find(item => item === id)
        if (section) navigate(section)
      }}
      anchor={<Button className="xmimo-work-nav-item" data-current={index === MOBILE_PRIMARY.length}
        aria-current={primaryIndex < 0 ? 'true' : undefined}
        aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(value => !value)}>
        <LuEllipsis size={20} aria-hidden="true" /><span>{t('workbench.more')}</span>
      </Button>}
    />
  </nav>
}

export function WorkbenchShell({ t, standalone, minimal, page, navigate, hasArchive, query, onQueryChange, children, footer }: ShellProps) {
  const rootId = useId()
  const scroll = useRef<HTMLDivElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const searchToggle = useRef<HTMLButtonElement>(null)
  const [searchOpen, setSearchOpen] = useState(false)
  const [touchSection, setTouchSection] = useState<WorkbenchSection | null>(null)
  const mobile = useMobileNavigation()
  const searching = Boolean(query.trim())
  const sections = workbenchSections(hasArchive)
  const active = workbenchSection(page)
  const previousPage = useRef(page)
  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0
    if (page !== previousPage.current) {
      setSearchOpen(false)
      if (workbenchSection(previousPage.current) !== workbenchSection(page)) title.current?.focus({ preventScroll: true })
      previousPage.current = page
    }
  }, [page, searching])
  useLayoutEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey || event.key.toLowerCase() !== 'k'
        || event.defaultPrevented || event.isComposing || !scroll.current?.getClientRects().length) return
      if (document.querySelector('[role="dialog"][aria-modal="true"], dialog[open]')) return
      if (!standalone && !scroll.current.closest('.xmimo-workbench')?.contains(document.activeElement)) return
      event.preventDefault()
      setSearchOpen(true)
      requestAnimationFrame(() => { search.current?.focus(); search.current?.select() })
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [standalone])
  const closeSearch = () => {
    setSearchOpen(false)
    onQueryChange('')
    searchToggle.current?.focus()
  }
  const go: WorkbenchNavigate = next => {
    setSearchOpen(false)
    navigate(next)
    if (page === next && scroll.current) scroll.current.scrollTop = 0
  }
  const navigation = (section: WorkbenchSection) => {
    const Icon = SECTION_ICONS[section]
    const label = t(SECTION_LABELS[section])
    return <Tooltip key={section} label={label} side="right" portal onlyWhenClipped openOnClick={touchSection === section}>
      <Button className="xmimo-work-nav-item" aria-label={label} data-current={active === section}
        aria-current={active === section ? 'page' : undefined}
        onPointerDown={event => setTouchSection(event.pointerType === 'touch' ? section : null)}
        onKeyDown={() => setTouchSection(null)} onClick={() => go(section)}>
        <Icon size={18} aria-hidden="true" /><span className="xmimo-work-nav-label">{label}</span>
      </Button>
    </Tooltip>
  }
  const tabs = [
    { value: 'connections', label: t('workbench.connectionTab') },
    { value: 'api', label: t('workbench.api') },
  ] as const
  const showTabs = active === 'connections' && !searching
  const artwork = minimal ? undefined : {
    '--work-coast': artworkImage(TTS_WORKBENCH_ART.coast),
    '--work-song': artworkImage(TTS_WORKBENCH_ART.song),
    '--work-call': artworkImage(TTS_WORKBENCH_ART.call),
  } as CSSProperties

  return <section className="xmimo-ui-scope xmimo-workbench" aria-label={t('settings.voiceSettingsNav')}
    data-standalone={standalone} data-mobile={mobile}>
    <div className="xmimo-work-frame" data-minimal={minimal} data-search-open={searchOpen || searching} style={artwork}>
      {!mobile && <aside className="xmimo-work-rail">
        <WorkbenchBrand t={t} />
        <nav aria-label={t('workbench.nav')}>
          {navigation('overview')}
          {WORKBENCH_GROUPS.map(group => {
            const visible = group.items.filter(item => sections.includes(item))
            if (!visible.length) return null
            return <div key={group.id} className="xmimo-work-nav-section" role="group" aria-label={t(group.label)}>
              <div className="xmimo-work-nav-group" aria-hidden="true">{t(group.label)}</div>
              {visible.map(navigation)}
            </div>
          })}
          <div className="xmimo-work-utilities">{WORKBENCH_UTILITIES.map(navigation)}</div>
        </nav>
      </aside>}
      <div className="xmimo-work-stage">
        <div className="xmimo-work-scroll" ref={scroll}>
          <div className="xmimo-work-content">
            <header className="xmimo-work-header">
              <div className="xmimo-work-heading">
                <h1 ref={title} tabIndex={-1}>{t(searching ? 'workbench.searchResults' : SECTION_LABELS[active])}</h1>
                {!searching && !minimal && <p>{t(PAGE_DESCRIPTIONS[page])}</p>}
              </div>
              <div className="xmimo-work-actions">
                <SettingsSearchInput t={t} inputRef={search} query={query} onQueryChange={onQueryChange} onClose={closeSearch} />
                <Button ref={searchToggle} className="xmimo-work-icon xmimo-work-search-trigger"
                  aria-label={t(searchOpen || searching ? 'workbench.searchClose' : 'settings.search')} aria-expanded={searchOpen || searching}
                  onClick={() => {
                    if (searchOpen || searching) closeSearch()
                    else { setSearchOpen(true); requestAnimationFrame(() => search.current?.focus()) }
                  }}>
                  {searchOpen || searching ? <LuX size={18} aria-hidden="true" /> : <LuSearch size={18} aria-hidden="true" />}
                </Button>
                <SourceAction t={t} />
                <QqGroupAction t={t} />
              </div>
            </header>
            {showTabs && <div className="xmimo-work-tabs">
              <SegmentedControl<WorkbenchPage> id={rootId} options={tabs} value={page} label={t(SECTION_LABELS[active])} onChange={go} />
            </div>}
            <div className={minimal ? 'xmimo-work-page xmimo-tts-card-minimal' : 'xmimo-work-page'}
              role={showTabs ? 'tabpanel' : undefined} id={showTabs ? rootId + '-' + page + '-panel' : undefined}
              aria-labelledby={showTabs ? rootId + '-' + page : undefined} data-page={searching ? 'search' : page}>
              {children}
            </div>
          </div>
        </div>
        {footer}
        {mobile && <MobileNavigation t={t} sections={sections} active={active} navigate={go} />}
      </div>
    </div>
  </section>
}
