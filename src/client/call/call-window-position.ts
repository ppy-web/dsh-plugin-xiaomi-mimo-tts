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
const COMPOSER_GAP = 12
const SIDE_MARGIN = 24
const SIDE_TOP_RATIO = .15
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
): WindowPoint {
  if (position === 'left') {
    return clampCallWindowPosition({
      left: SIDE_MARGIN,
      top: viewport.height * SIDE_TOP_RATIO,
    }, panel, viewport)
  }
  if (position === 'right') {
    return clampCallWindowPosition({
      left: viewport.width - panel.width - SIDE_MARGIN,
      top: viewport.height * SIDE_TOP_RATIO,
    }, panel, viewport)
  }
  const hasComposer = composer && composer.width > 0 && composer.height > 0
  const raw: WindowPoint = hasComposer
    ? {
        left: composer.left + (composer.width - panel.width) / 2,
        top: composer.top - panel.height - COMPOSER_GAP,
      }
    : {
        left: (viewport.width - panel.width) / 2,
        top: viewport.height - panel.height - FALLBACK_BOTTOM_OFFSET,
      }
  return clampCallWindowPosition(raw, panel, viewport)
}
