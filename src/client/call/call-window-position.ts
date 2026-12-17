import type { CallWindowPosition } from '../../types/voice-call.js'

export interface RectSize {
  width: number
  height: number
}

export interface RectBox extends RectSize {
  left: number
  top: number
}

export interface WindowPoint {
  left: number
  top: number
}

/** 窗口读数：视口尺寸 + 顶上被宿主窗控带固定遮挡的高度（`chromeTopInset`，纯浏览器为 0）。 */
export interface CallViewport extends RectSize {
  chromeTopInset?: number
}

const EDGE_MARGIN = 8
const PANE_MARGIN = 12
const COMPOSER_GAP = 12
const SIDE_GAP = 16
const NARROW_CENTER_EXTRA = 120
const FALLBACK_BOTTOM_OFFSET = 136

/** 区分“轻点人物互动”与“拖动通话窗”的最小位移阈值（像素）。 */
export const CALL_DRAG_THRESHOLD_PX = 5

const NON_DRAGGABLE_CALL_SELECTOR = [
  'button',
  'a',
  'input',
  'select',
  'textarea',
  'label',
  '[contenteditable="true"]',
  '[role="switch"]',
  '[role="tab"]',
  '[role="slider"]',
  '[role="menuitem"]',
  '.xmimo-call-options',
  '.xmimo-call-caption[data-draft="true"]',
].join(', ')

/** 判断按下的元素是否允许触发浮窗拖拽（跳过按钮、链接、表单、设置区与可滚动草稿字幕）。 */
export function isDraggableCallTarget(target: EventTarget | null): boolean {
  if (typeof Element === 'undefined' || !(target instanceof Element)) return true
  return target.closest(NON_DRAGGABLE_CALL_SELECTOR) === null
}

/** 判断指针相对按下起点是否已超过拖拽阈值。 */
export function exceedsCallDragThreshold(startX: number, startY: number, x: number, y: number): boolean {
  return Math.hypot(x - startX, y - startY) >= CALL_DRAG_THRESHOLD_PX
}

export function clampCallWindowPosition(point: WindowPoint, panel: RectSize, viewport: CallViewport): WindowPoint {
  const topFloor = Math.max(EDGE_MARGIN, clampTopInset(viewport.chromeTopInset))
  const maxLeft = Math.max(EDGE_MARGIN, viewport.width - panel.width - EDGE_MARGIN)
  const maxTop = Math.max(topFloor, viewport.height - panel.height - EDGE_MARGIN)
  return {
    left: Math.round(Math.max(EDGE_MARGIN, Math.min(point.left, maxLeft))),
    top: Math.round(Math.max(topFloor, Math.min(point.top, maxTop))),
  }
}

export function resolveCallWindowPosition(
  position: CallWindowPosition,
  panel: RectSize,
  viewport: CallViewport,
  composer?: RectBox | null,
  pane?: RectBox | null,
): WindowPoint {
  const hasPane = pane && pane.width > 0
  const boundsLeft = hasPane ? Math.max(EDGE_MARGIN, pane.left + PANE_MARGIN) : PANE_MARGIN
  const boundsRight = hasPane
    ? Math.min(viewport.width - EDGE_MARGIN, pane.left + pane.width - PANE_MARGIN)
    : viewport.width - PANE_MARGIN
  const availableWidth = Math.max(0, boundsRight - boundsLeft)
  const minLeft = Math.min(boundsLeft, Math.max(EDGE_MARGIN, viewport.width - panel.width - EDGE_MARGIN))
  const maxLeft = Math.max(minLeft, Math.min(boundsRight - panel.width, viewport.width - panel.width - EDGE_MARGIN))

  const hasComposer = composer && composer.width > 0 && composer.height > 0
  const rawTop = hasComposer
    ? composer.top - panel.height - COMPOSER_GAP
    : viewport.height - panel.height - FALLBACK_BOTTOM_OFFSET
  const centerLeft = hasComposer
    ? composer.left + (composer.width - panel.width) / 2
    : (boundsLeft + boundsRight - panel.width) / 2

  let rawLeft: number
  if (position === 'composer' || availableWidth < panel.width + NARROW_CENTER_EXTRA) {
    rawLeft = centerLeft
  } else if (position === 'right') {
    const outsideRight = hasComposer ? composer.left + composer.width + SIDE_GAP : maxLeft
    rawLeft = outsideRight + panel.width <= boundsRight ? outsideRight : maxLeft
  } else {
    const outsideLeft = hasComposer ? composer.left - SIDE_GAP - panel.width : minLeft
    rawLeft = outsideLeft >= boundsLeft ? outsideLeft : minLeft
  }

  const clampedLeft = Math.max(minLeft, Math.min(rawLeft, maxLeft))
  return clampCallWindowPosition({ left: clampedLeft, top: rawTop }, panel, viewport)
}

/** 顶界读数的非负夹取：负值与非有限值都按 0（读数失败的半径只到这一格）。 */
export function clampTopInset(inset: number | undefined): number {
  const value = inset ?? 0
  return Number.isFinite(value) ? Math.max(0, value) : 0
}

/**
 * 宿主窗控带（DSH Desktop 的 Windows 标题栏：缩小 / 最大化 / 关闭栏，整条是窗口拖拽区）
 * 对视口顶的固定遮挡高度。可达性口径：有 Windows 窗控栏且非全屏 = 栏高本身；全屏与
 * 纯浏览器 = 0。读数先读根节点行内 `--dsh-windows-titlebar-height`，读不到再按计算值
 * 取同一族变量（`--dsh-frame-chrome-top` 优先）；都读不到仍按 0，不猜一个栏高。
 */
export function frameTopInsetOf(element: HTMLElement | null): number {
  if (element === null || !element.hasAttribute('data-windows-titlebar') || element.hasAttribute('data-fullscreen')) return 0
  const inline = Number.parseFloat(element.style.getPropertyValue('--dsh-windows-titlebar-height'))
  if (Number.isFinite(inline)) return clampTopInset(inline)
  const computed = element.ownerDocument?.defaultView?.getComputedStyle(element) ?? null
  if (computed !== null) {
    for (const name of ['--dsh-frame-chrome-top', '--dsh-windows-titlebar-height']) {
      const value = Number.parseFloat(computed.getPropertyValue(name))
      if (Number.isFinite(value)) return clampTopInset(value)
    }
  }
  return 0
}

/** 一次读全窗口读数：尺寸与窗外带安全顶同一次取，夹取与落位都从这里进。 */
export function readCallViewport(win: Window | null = typeof window === 'undefined' ? null : window): CallViewport {
  return {
    width: win?.innerWidth ?? 1024,
    height: win?.innerHeight ?? 768,
    chromeTopInset: clampTopInset(frameTopInsetOf(win?.document?.documentElement ?? null)),
  }
}

/**
 * 根节点窗控带标记的 DOM 变更监听：桌面 preload 在 document-start 读不到根节点时会把
 * `data-windows-titlebar` 与栏高推迟到 DOMContentLoaded 才写，那次写入不一定触发 resize。
 * 标记一变就回调重读窗口读数；返回清理函数。
 */
export function observeCallFrameChrome(
  onChange: () => void,
  root: HTMLElement | null = typeof document === 'undefined' ? null : document.documentElement,
): () => void {
  if (root === null || typeof MutationObserver === 'undefined') return () => {}
  const observer = new MutationObserver((records) => {
    if (records.some((record) =>
      record.attributeName === 'data-windows-titlebar'
      || record.attributeName === 'data-fullscreen'
      || record.attributeName === 'style')) onChange()
  })
  observer.observe(root, { attributes: true, attributeFilter: ['data-windows-titlebar', 'data-fullscreen', 'style'] })
  return () => observer.disconnect()
}
