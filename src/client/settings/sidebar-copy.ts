import { bilingual } from '../bilingual.js'
export const { zh: sidebarZh, en: sidebarEn } = bilingual([
  ["settings.mountSidebar", "挂载侧栏", "Mount to sidebar"], ["settings.unmountSidebar", "退出侧栏", "Remove from sidebar"],
  ["settings.mountingSidebar", "正在挂载侧栏，请稍候…", "Mounting to sidebar, please wait…"], ["settings.unmountingSidebar", "正在退出侧栏，请稍候…", "Removing from sidebar, please wait…"],
  ["settings.voiceSettingsNav", "音色工坊", "Voice Studio"], ["settings.voiceSettingsDescription", "配置音色、试听与音效", "Configure voices, previews, and sound effects"],
  ["settings.sidebarPlacementHint", "挂载后可在宿主“更多”中管理固定；退出侧栏会移除入口。", "After mounting, manage pinning in the host’s More menu. Removing from the sidebar removes the entry."],
  ["settings.pluginDetails", "插件详情", "Plugin details"],
])
