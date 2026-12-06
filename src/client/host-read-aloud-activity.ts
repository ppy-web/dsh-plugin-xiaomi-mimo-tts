import { BooleanActivity } from './plugin-activity.js'
const ACTIVE_HOST_READ_ALOUD = '[data-read-aloud="loading"], [data-read-aloud="playing"]'
const HOST_READ_ALOUD = '[data-read-aloud]'
function hasReadAloudNode(list: ArrayLike<Node>): boolean {
  for (let i = 0; i < list.length; i += 1) {
    const node = list[i]!; if (node.nodeType !== 1) continue; const element = node as Element; if (element.matches(HOST_READ_ALOUD)) return true
    if ((element.childElementCount === undefined || element.childElementCount > 0) && element.querySelector?.(HOST_READ_ALOUD) !== null && element.querySelector !== undefined) return true
  }
  return false
}
export class HostReadAloudActivity extends BooleanActivity {
  private observer: MutationObserver | null = null; private enabled = false
  constructor(private readonly document: Document) { super() }
  private sync(): void { this.publish(this.enabled && this.document.querySelector(ACTIVE_HOST_READ_ALOUD) !== null) }
  setEnabled(enabled: boolean): void {
    if (this.enabled === enabled) return; this.enabled = enabled; if (!enabled) { this.observer?.disconnect(); this.observer = null; this.publish(false); return }
    const observer = new MutationObserver(records => {
      if (this.observer !== observer) return
      for (let i = 0; i < records.length; i += 1) {
        const record = records[i]!; if (record.type === 'attributes' || hasReadAloudNode(record.addedNodes) || hasReadAloudNode(record.removedNodes)) { this.sync(); return }
      }
    })
    this.observer = observer; observer.observe(this.document, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-read-aloud'] }); this.sync()
  }
  dispose(): void { this.enabled = false; this.observer?.disconnect(); this.observer = null; this.publish(false) }
}
