export interface RectSize {
  width: number
  height: number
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
const COMPOSER_GAP = 12

/** 区分“轻点人物互动”与“拖动通话窗”的最小位移阈值（像素）。 */
export const CALL_DRAG_THRESHOLD_PX = 5

/** 通话窗右侧自动吸附状态。 */
export type CallWindowDock = 'right' | null

/** 贴边后向左拖出并解除吸附的最小横向位移（像素）。 */
export const CALL_DOCK_UNLATCH_PX = 28

/** 指针靠近右边缘触发吸附预告的感应宽度（像素）。 */
export const CALL_DOCK_POINTER_EDGE_PX = 14

const DOCK_EXIT_HYSTERESIS_PX = 10

export interface CallClampOptions {
  bottomInset?: number
  flushBottom?: boolean
}

export interface CallDragOptions extends CallClampOptions {
  dockable?: boolean
  pointerX?: number
  wasPreview?: boolean
  dockBottomInset?: number
}

export interface CallDragResult {
  point: WindowPoint
  dockPreview: CallWindowDock
}

/** 计算拖拽中的浮窗落点：允许右侧橡皮筋过拉并给出带迟滞的吸附预告。 */
export function resolveCallDragPosition(
  point: WindowPoint,
  panel: RectSize,
  viewport: CallViewport,
  options?: CallDragOptions,
): CallDragResult {
  if (!options?.dockable) {
    return {
      point: clampCallWindowPosition(point, panel, viewport, options),
      dockPreview: null,
    }
  }
  const topFloor = Math.max(EDGE_MARGIN, clampTopInset(viewport.chromeTopInset))
  const maxLeft = Math.max(EDGE_MARGIN, viewport.width - panel.width - EDGE_MARGIN)
  const overshoot = point.left - maxLeft
  const triggerPx = Math.min(28, Math.max(14, Math.round(panel.width * 0.22)))
  const pointerX = options.pointerX
  let dockPreview: CallWindowDock
  if (options.wasPreview) {
    const exitEdge = typeof pointerX === 'number'
      && pointerX >= viewport.width - (CALL_DOCK_POINTER_EDGE_PX + DOCK_EXIT_HYSTERESIS_PX)
      && overshoot >= 0
    dockPreview = (overshoot >= triggerPx - DOCK_EXIT_HYSTERESIS_PX || exitEdge) ? 'right' : null
  } else {
    const pointerAtEdge = typeof pointerX === 'number'
      && pointerX >= viewport.width - CALL_DOCK_POINTER_EDGE_PX
      && overshoot >= 0
    dockPreview = (overshoot >= triggerPx || pointerAtEdge) ? 'right' : null
  }
  const previewFlushBottom = dockPreview === 'right' && typeof options.dockBottomInset === 'number'
  const bottomInset = previewFlushBottom ? options.dockBottomInset : options.bottomInset
  const bottomMargin = previewFlushBottom || options.flushBottom ? 0 : EDGE_MARGIN
  const visibleHeight = Math.max(0, panel.height - Math.max(0, bottomInset ?? 0))
  const maxTop = Math.max(topFloor, viewport.height - visibleHeight - bottomMargin)
  const top = Math.round(Math.max(topFloor, Math.min(point.top, maxTop)))
  let left: number
  if (overshoot <= 0) {
    left = Math.round(Math.max(EDGE_MARGIN, point.left))
  } else {
    const maxOvershoot = Math.min(56, Math.max(20, Math.round(panel.width * 0.34)))
    const damped = Math.round(maxOvershoot * (1 - Math.exp(-overshoot / 72)))
    left = Math.round(maxLeft + damped)
  }
  return { point: { left, top }, dockPreview }
}

/** 判断在贴边状态下拖动是否已向左拉出超过解吸附阈值。 */
export function shouldUnlatchDockedDrag(startX: number, currentX: number, dock: CallWindowDock): boolean {
  return dock === 'right' && startX - currentX >= CALL_DOCK_UNLATCH_PX
}

/** 计算右侧贴边态的锚点位置：收起操作条贴紧视口最右边，人物窗口停在 maxLeft 再由 CSS 位移探头。 */
export function resolveDockedWindowPosition(
  top: number,
  panel: RectSize,
  viewport: CallViewport,
  compact: boolean,
  options?: CallClampOptions,
): WindowPoint {
  const topFloor = Math.max(EDGE_MARGIN, clampTopInset(viewport.chromeTopInset))
  const bottomMargin = !compact && options?.flushBottom ? 0 : EDGE_MARGIN
  const visibleHeight = compact ? panel.height : Math.max(0, panel.height - Math.max(0, options?.bottomInset ?? 0))
  const maxTop = Math.max(topFloor, viewport.height - visibleHeight - bottomMargin)
  const clampedTop = Math.round(Math.max(topFloor, Math.min(top, maxTop)))
  const left = compact
    ? Math.round(Math.max(0, viewport.width - panel.width))
    : Math.round(Math.max(EDGE_MARGIN, viewport.width - panel.width - EDGE_MARGIN))
  return { left, top: clampedTop }
}

const NON_DRAGGABLE_CALL_SELECTOR = [
  // 收起态的响应球与贴边隐藏的展开触发区支持轻点展开，拖动时由浮窗取消点击。
  'button:not(.xmimo-call-mini-orb .xmimo-caption-voice-button, .xmimo-call-dock-bar, .xmimo-call-dock-hit)',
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

export function clampCallWindowPosition(point: WindowPoint, panel: RectSize, viewport: CallViewport, options?: CallClampOptions): WindowPoint {
  const topFloor = Math.max(EDGE_MARGIN, clampTopInset(viewport.chromeTopInset))
  const maxLeft = Math.max(EDGE_MARGIN, viewport.width - panel.width - EDGE_MARGIN)
  const bottomMargin = options?.flushBottom ? 0 : EDGE_MARGIN
  const visibleHeight = Math.max(0, panel.height - Math.max(0, options?.bottomInset ?? 0))
  const maxTop = Math.max(topFloor, viewport.height - visibleHeight - bottomMargin)
  return {
    left: Math.round(Math.max(EDGE_MARGIN, Math.min(point.left, maxLeft))),
    top: Math.round(Math.max(topFloor, Math.min(point.top, maxTop))),
  }
}

export function resolveCallWindowPosition(panel: RectSize, viewport: CallViewport, composer?: WindowPoint & RectSize): WindowPoint {
  return clampCallWindowPosition({
    left: composer ? composer.left + (composer.width - panel.width) / 2 : (viewport.width - panel.width) / 2,
    top: composer ? composer.top - panel.height - COMPOSER_GAP : (viewport.height + clampTopInset(viewport.chromeTopInset) - panel.height) / 2,
  }, panel, viewport)
}

export function findCallComposer(document: Document, viewport: CallViewport, sessionId?: string): { element: HTMLElement; rect: DOMRect } | undefined {
  let visibleComposer: { element: HTMLElement; rect: DOMRect } | undefined
  for (const element of document.querySelectorAll<HTMLElement>('[data-conversation-variant="main"] [data-composer-card]')) {
    const main = element.closest<HTMLElement>('[data-conversation-variant]')
    if (main?.dataset.conversationVariant !== 'main' || !element.checkVisibility({ visibilityProperty: true })) continue
    const rect = element.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0 || rect.bottom <= 0 || rect.right <= 0 || rect.top >= viewport.height || rect.left >= viewport.width) continue
    const composer = { element, rect }
    if (sessionId && main.dataset.conversationSession === sessionId) return composer
    if (!visibleComposer || element.contains(document.activeElement)) visibleComposer = composer
  }
  return visibleComposer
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
