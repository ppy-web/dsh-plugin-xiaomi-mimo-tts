import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Button, Menu, SegmentedControl, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import {
  LuArchive, LuAudioLines, LuBookOpen, LuEllipsis, LuLayoutGrid, LuLink, LuMenu, LuPhone,
  LuSearch, LuServerCog, LuSlidersHorizontal, LuSparkles, LuSquareChartGantt, LuVolume2, LuX,
} from 'react-icons/lu'
import { TTS_HISTORY_EMPTY_ASSET_ROUTE, TTS_VERSION, TTS_WORKBENCH_ART } from '../shared.js'
import { hostRoute } from '../host-route.js'
import type { Translate } from '../localization.js'
import { SettingsSearchInput } from './settings-search-input.js'
import { QqGroupAction } from './voice-reading-links.js'
import {
  MOBILE_PRIMARY_SECTIONS, PAGE_DESCRIPTIONS, SECTION_LABELS, WORKBENCH_UTILITIES, workbenchSection, workbenchSections,
  type WorkbenchNavigate, type WorkbenchPage, type WorkbenchSection,
} from './workbench-navigation.js'

const SECTION_ICONS = {
  overview: LuLayoutGrid, voices: LuAudioLines, providers: LuServerCog, playback: LuVolume2, call: LuPhone, studio: LuSquareChartGantt,
  connections: LuLink, archive: LuArchive, appearance: LuSparkles, settings: LuSlidersHorizontal,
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

function NavigationMenu({ t, sections, active, navigate, bottom = false }: {
  t: Translate; sections: readonly WorkbenchSection[]; active: WorkbenchSection; navigate: WorkbenchNavigate; bottom?: boolean
}) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const Icon = bottom ? LuEllipsis : LuMenu
  return <Menu open={open} onClose={() => setOpen(false)} portal autoFocus
    side={bottom ? 'top' : 'bottom'} align={bottom ? 'end' : 'start'}
    selectedId={active} className="xmimo-work-menu"
    items={sections.map(id => {
      const ItemIcon = SECTION_ICONS[id]
      return { id, label: t(SECTION_LABELS[id]), icon: <ItemIcon size={16} aria-hidden="true" /> }
    })}
    onSelect={id => {
      setOpen(false)
      const next = sections.find(section => section === id)
      if (next) navigate(next)
    }}
    anchor={<Button ref={trigger} className={bottom ? 'xmimo-work-nav-item' : 'xmimo-work-icon'}
      aria-label={t(bottom ? 'workbench.more' : 'workbench.nav')} aria-haspopup="menu" aria-expanded={open}
      data-current={bottom && sections.includes(active)}
      onClick={() => setOpen(value => !value)}>
      <Icon size={19} aria-hidden="true" />
      {bottom && <span>{t('workbench.more')}</span>}
    </Button>}
  />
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

export function WorkbenchShell({ t, standalone, minimal, page, navigate, hasArchive, query, onQueryChange, children, footer }: ShellProps) {
  const rootId = useId()
  const scroll = useRef<HTMLDivElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const searchToggle = useRef<HTMLButtonElement>(null)
  const [searchOpen, setSearchOpen] = useState(false)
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
  const navigation = (section: WorkbenchSection, short = false) => {
    const Icon = SECTION_ICONS[section]
    const label = short && section === 'voices' ? 'workbench.voiceShort'
      : short && section === 'playback' ? 'workbench.playShort'
      : short && section === 'call' ? 'workbench.callShort' : SECTION_LABELS[section]
    return <Button key={section} className="xmimo-work-nav-item" data-current={active === section}
      aria-current={active === section ? 'page' : undefined} onClick={() => go(section)}>
      <Icon size={18} aria-hidden="true" /><span>{t(label)}</span>
    </Button>
  }
  const tabs = [
    { value: 'connections', label: t('workbench.connectionTab') },
    { value: 'api', label: t('workbench.api') },
  ] as const
  const showTabs = active === 'connections' && !searching
  const menu = { t, sections, active, navigate: go }
  const artwork = minimal ? undefined : {
    '--work-coast': artworkImage(TTS_WORKBENCH_ART.coast),
    '--work-song': artworkImage(TTS_WORKBENCH_ART.song),
  } as CSSProperties

  return <section className="xmimo-ui-scope xmimo-workbench" aria-label={t('settings.voiceSettingsNav')} data-standalone={standalone}>
    <div className="xmimo-work-frame" data-minimal={minimal} data-search-open={searchOpen || searching} style={artwork}>
      <aside className="xmimo-work-rail">
        <WorkbenchBrand t={t} />
        <nav aria-label={t('workbench.nav')}>
          {sections.slice(0, -WORKBENCH_UTILITIES.length).map(section => navigation(section))}
          <div className="xmimo-work-utilities">{WORKBENCH_UTILITIES.map(section => navigation(section))}</div>
        </nav>
        <small className="xmimo-work-version">{t('settings.voiceSettingsNav')} · v{TTS_VERSION}</small>
      </aside>
      <div className="xmimo-work-stage">
        <div className="xmimo-work-scroll" ref={scroll}>
          <div className="xmimo-work-content">
            <header className="xmimo-work-header">
              <div className="xmimo-work-compact-brand">
                <div className="xmimo-work-menu-trigger"><NavigationMenu {...menu} /></div>
                <WorkbenchBrand t={t} />
              </div>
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
                <Tooltip label={t('workbench.help')} side="bottom" portal>
                  <Button variant="outline" className="xmimo-work-icon" aria-label={t('workbench.help')} onClick={() => go('settings')}>
                    <LuBookOpen size={17} aria-hidden="true" />
                  </Button>
                </Tooltip>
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
        <nav className="xmimo-work-bottom" aria-label={t('workbench.nav')}>
          {MOBILE_PRIMARY_SECTIONS.map(section => navigation(section, true))}
          <NavigationMenu {...menu} sections={sections.filter(section => !MOBILE_PRIMARY_SECTIONS.includes(section))} bottom />
        </nav>
      </div>
    </div>
  </section>
}
