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

const EDGE_MARGIN = 8
const PANE_MARGIN = 12
const COMPOSER_GAP = 12
const SIDE_GAP = 16
const NARROW_CENTER_EXTRA = 120
const FALLBACK_BOTTOM_OFFSET = 136

export function clampCallWindowPosition(point: WindowPoint, panel: RectSize, viewport: RectSize): WindowPoint {
  const maxLeft = Math.max(EDGE_MARGIN, viewport.width - panel.width - EDGE_MARGIN)
  const maxTop = Math.max(EDGE_MARGIN, viewport.height - panel.height - EDGE_MARGIN)
  return {
    left: Math.round(Math.max(EDGE_MARGIN, Math.min(point.left, maxLeft))),
    top: Math.round(Math.max(EDGE_MARGIN, Math.min(point.top, maxTop))),
  }
}

export function resolveCallWindowPosition(
  position: CallWindowPosition,
  panel: RectSize,
  viewport: RectSize,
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
