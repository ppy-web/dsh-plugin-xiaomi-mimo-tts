/** 鼠标移开或键盘焦点离开后，开始渐隐控件前的缓冲时长（毫秒）。 */
export const IMMERSIVE_HIDE_DELAY_MS = 650

/** 刚接通进入沉浸模式时，多保留一段时间便于确认操作按钮位置（毫秒）。 */
export const IMMERSIVE_INITIAL_DELAY_MS = 1400

/** 触屏轻触唤出控件后，无操作自动渐隐的等待时长（毫秒）。 */
export const IMMERSIVE_TOUCH_HIDE_MS = 3800

export interface ImmersiveChromeState {
  immersive: boolean
  compact: boolean
  configuring: boolean
  hasError: boolean
  connecting: boolean
  split: boolean
  hovered: boolean
  keyboardFocused: boolean
  dragging: boolean
}

/** 是否启用全透明沉浸外观；收起为浮球、打开设置或出现异常时恢复深色卡片底色。 */
export function isImmersiveSurface(
  state: Pick<ImmersiveChromeState, 'immersive' | 'compact' | 'configuring' | 'hasError'>,
): boolean {
  return state.immersive && !state.compact && !state.configuring && !state.hasError
}

/** 沉浸外观下是否需要暂时保持控件常显，避免打断交互或掩盖待发送草稿。 */
export function isImmersiveChromePinned(state: ImmersiveChromeState): boolean {
  return !isImmersiveSurface(state)
    || state.connecting
    || state.split
    || state.hovered
    || state.keyboardFocused
    || state.dragging
}

/** 当前是否处于隐藏非必要控件、仅保留人物形象与背景光晕的静默态。 */
export function resolveImmersiveIdle(state: ImmersiveChromeState, chromeVisible: boolean): boolean {
  return isImmersiveSurface(state) && !chromeVisible && !isImmersiveChromePinned(state)
}

/** 根据触发来源计算下一次自动渐隐前的缓冲时长。 */
export function resolveImmersiveHideDelay(options: { touchRevealed: boolean; initialReveal: boolean }): number {
  if (options.touchRevealed) return IMMERSIVE_TOUCH_HIDE_MS
  if (options.initialReveal) return IMMERSIVE_INITIAL_DELAY_MS
  return IMMERSIVE_HIDE_DELAY_MS
}
