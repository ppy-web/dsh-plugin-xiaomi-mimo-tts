import {
  Player,
  modelFiles,
  packageModelJson,
  type LoadOptions,
  type ModelInfo,
  type ModelSource,
} from '@livliv-dev/player'

/**
 * 去掉模型清单里的水印标记，同时保留作者、协议等元数据。
 */
export function stripLive2dWatermark(model: unknown): unknown {
  if (!model || typeof model !== 'object' || Array.isArray(model)) return model
  const next: Record<string, unknown> = { ...(model as Record<string, unknown>) }
  delete next.watermark
  if (next.meta && typeof next.meta === 'object' && !Array.isArray(next.meta)) {
    next.meta = { ...(next.meta as Record<string, unknown>), watermark: { kind: 'none' } }
  }
  return next
}

/**
 * 在不修改原始文件映射的前提下，返回去除水印标记后的模型文件映射。
 */
export async function stripModelPackageWatermark(files: Map<string, Blob>): Promise<Map<string, Blob>> {
  const modelPath = packageModelJson(files.keys())
  if (!modelPath) return files
  const entry = files.get(modelPath)
  if (!entry) return files
  let parsed: unknown
  try {
    parsed = JSON.parse(await entry.text())
  } catch {
    return files
  }
  const updated = stripLive2dWatermark(parsed)
  const cleaned = new Map(files)
  cleaned.set(modelPath, new Blob([JSON.stringify(updated)], { type: 'application/json' }))
  return cleaned
}

/**
 * 包装 LivLiv Player，在加载前自动清除模型的水印绘制标记。
 */
export class CallLive2dPlayer extends Player {
  private pendingLoad: AbortController | null = null
  private isDisposed = false

  override async load(source: ModelSource, options: LoadOptions = {}): Promise<ModelInfo> {
    if (this.isDisposed || this.contextLost) return super.load(source, options)
    if (options.signal?.aborted) throw options.signal.reason
    this.pendingLoad?.abort(new DOMException('LivLiv: a newer load took its place', 'AbortError'))
    const controller = new AbortController()
    this.pendingLoad = controller
    const signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal
    try {
      const files = await modelFiles(source, options.onProgress ? { signal, onProgress: options.onProgress } : { signal })
      signal.throwIfAborted()
      const cleaned = await stripModelPackageWatermark(files)
      signal.throwIfAborted()
      return await super.load(cleaned, { ...options, signal })
    } finally {
      if (this.pendingLoad === controller) this.pendingLoad = null
    }
  }

  override dispose(options?: { release?: boolean }): void {
    this.isDisposed = true
    this.pendingLoad?.abort(new DOMException('LivLiv: the player was disposed', 'AbortError'))
    this.pendingLoad = null
    super.dispose(options)
  }
}
