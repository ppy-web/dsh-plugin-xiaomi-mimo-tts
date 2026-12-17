const TOP_MARGIN = .035
const MIN_ZOOM_RATIO = .8

// Keep the original bottom edge visible while fitting artwork that extends above the bust view.
export function bustFitZoom(top: number, bottom: number, zoom: number): number {
  const span = bottom - top
  if (!Number.isFinite(span) || top <= 0 || bottom <= 0 || span <= 0) return zoom
  const fitted = zoom * span * (1 - TOP_MARGIN) / bottom
  // Avoid making the character much smaller when a model has a very different composition.
  return fitted >= zoom * MIN_ZOOM_RATIO ? Math.min(zoom, fitted) : zoom
}

export function bustFitOffset(top: number, bottom: number): number {
  const span = bottom - top
  return Number.isFinite(span) && span > 0 ? (top + span * TOP_MARGIN) / span : 0
}
