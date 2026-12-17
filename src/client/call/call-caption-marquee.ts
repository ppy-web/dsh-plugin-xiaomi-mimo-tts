/** 字幕溢出时左右往返滚动的基准速度（像素/秒）。 */
export const CAPTION_MARQUEE_SPEED_PX_S = 26

/** 单程滚动的最短时长（毫秒），避免仅溢出少量像素时显得急促。 */
export const CAPTION_MARQUEE_MIN_TRAVEL_MS = 900

/** 滚动前在左端起点停留的时长（毫秒），方便先看清开头。 */
export const CAPTION_MARQUEE_START_HOLD_MS = 650

/** 滚到右端末尾后停留的时长（毫秒），方便看完结尾再缓慢滚回。 */
export const CAPTION_MARQUEE_END_HOLD_MS = 850

/** 忽略亚像素取整造成的极小溢出（像素）。 */
export const CAPTION_MARQUEE_OVERFLOW_EPSILON_PX = 1

export interface CaptionMarqueePlan {
  /** 需要向左平移的总距离（正整数像素）。 */
  distance: number
  /** 完整一次“停顿 → 左滚 → 停顿 → 右滚”的周期时长（毫秒）。 */
  durationMs: number
  /** 左端停顿结束时的归一化关键帧偏移量（0–1）。 */
  startHoldEnd: number
  /** 向左滚到底时的归一化关键帧偏移量（0–1）。 */
  forwardEnd: number
  /** 右端停顿结束时的归一化关键帧偏移量（0–1）。 */
  endHoldEnd: number
}

/** 计算单行字幕是否溢出以及左右往返缓慢滚动的时间轴；未溢出或入参无效时返回 null。 */
export function computeCaptionMarquee(contentWidth: number, viewportWidth: number): CaptionMarqueePlan | null {
  if (!Number.isFinite(contentWidth) || !Number.isFinite(viewportWidth)) return null
  if (contentWidth <= 0 || viewportWidth <= 0) return null
  const rawOverflow = contentWidth - viewportWidth
  if (rawOverflow <= CAPTION_MARQUEE_OVERFLOW_EPSILON_PX) return null
  const distance = Math.ceil(rawOverflow)
  const travelMs = Math.max(CAPTION_MARQUEE_MIN_TRAVEL_MS, Math.round((distance / CAPTION_MARQUEE_SPEED_PX_S) * 1000))
  const durationMs = CAPTION_MARQUEE_START_HOLD_MS + travelMs + CAPTION_MARQUEE_END_HOLD_MS + travelMs
  return {
    distance,
    durationMs,
    startHoldEnd: CAPTION_MARQUEE_START_HOLD_MS / durationMs,
    forwardEnd: (CAPTION_MARQUEE_START_HOLD_MS + travelMs) / durationMs,
    endHoldEnd: (CAPTION_MARQUEE_START_HOLD_MS + travelMs + CAPTION_MARQUEE_END_HOLD_MS) / durationMs,
  }
}

/** 将连续空白与换行折叠为单个空格，保证单行字幕不发生折行。 */
export function normalizeSingleLineCaption(text: string): string {
  return text.replace(/\s+/gu, ' ').trim()
}
