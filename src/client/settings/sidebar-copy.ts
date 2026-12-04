export const sidebarZh = {
  'settings.mountSidebar': '挂载侧栏',
  'settings.unmountSidebar': '退出侧栏',
  'settings.mountingSidebar': '正在挂载侧栏，请稍候…',
  'settings.unmountingSidebar': '正在退出侧栏，请稍候…',
  'settings.voiceSettingsNav': '音色工坊',
  'settings.voiceSettingsDescription': '配置音色、试听与音效',
  'settings.sidebarPlacementHint': '挂载后可在宿主“更多”中管理固定；退出侧栏会移除入口。',
  'settings.pluginDetails': '插件详情',
} as const

export const sidebarEn: Record<keyof typeof sidebarZh, string> = {
  'settings.mountSidebar': 'Mount to sidebar',
  'settings.unmountSidebar': 'Remove from sidebar',
  'settings.mountingSidebar': 'Mounting to sidebar, please wait…',
  'settings.unmountingSidebar': 'Removing from sidebar, please wait…',
  'settings.voiceSettingsNav': 'Voice Studio',
  'settings.voiceSettingsDescription': 'Configure voices, previews, and sound effects',
  'settings.sidebarPlacementHint': 'After mounting, manage pinning in the host’s More menu. Removing from the sidebar removes the entry.',
  'settings.pluginDetails': 'Plugin details',
} as const
