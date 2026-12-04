import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import fc from 'fast-check'
import { loadClientModule } from './helpers/client-modules.mjs'

// Commit the hook's effect after attaching its ref, as React does for a mounted panel.
const hookRuntime = `
  export const useRef = current => ({ current })
  export const useEffect = effect => globalThis.__accordionEffects.push(effect)
  export const useLayoutEffect = useEffect
`
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'react' && context.parentURL?.toLowerCase().endsWith('/src/client/settings/accordion-viewport.ts')) {
      return { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(hookRuntime)}` }
    }
    return nextResolve(specifier, context)
  },
})
const { useAccordionViewport } = await loadClientModule('src/client/settings/accordion-viewport.ts')

function eventTarget() {
  const listeners = new Map()
  return {
    listeners,
    addEventListener(type, listener) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type).add(listener)
    },
    removeEventListener(type, listener) { listeners.get(type)?.delete(listener) },
    dispatch(type) { for (const listener of listeners.get(type) ?? []) listener() },
  }
}

function fixture({ viewportHeight, viewportTop, scrollerTop, clientTop, headerHeight }) {
  const frames = new Map()
  let nextFrame = 1
  let writes = 0
  let maxHeight = ''
  const visualViewport = { ...eventTarget(), height: viewportHeight, offsetTop: viewportTop }
  const window = { ...eventTarget(), innerHeight: viewportHeight, visualViewport }
  const scroller = {
    parentElement: null, clientHeight: 100, clientTop,
    getBoundingClientRect: () => ({ top: scrollerTop }),
    querySelectorAll: () => [],
  }
  const section = {
    parentElement: scroller,
    querySelector: () => ({ offsetHeight: headerHeight }),
    getBoundingClientRect: () => ({ top: scrollerTop, height: 50 }),
  }
  const content = { style: { get maxHeight() { return maxHeight }, set maxHeight(value) { maxHeight = value; writes += 1 } } }
  const region = { firstElementChild: content, closest: () => section }
  let observer
  class Observer {
    constructor(callback) { this.callback = callback; this.observed = []; this.disconnected = false; observer = this }
    observe(element) { this.observed.push(element) }
    disconnect() { this.disconnected = true; this.observed = [] }
    deliver() { if (!this.disconnected) this.callback([]) }
  }
  Object.assign(globalThis, {
    __accordionEffects: [], window, document: { scrollingElement: null }, ResizeObserver: Observer,
    getComputedStyle: () => ({ overflowY: 'auto' }),
    requestAnimationFrame(callback) { const id = nextFrame++; frames.set(id, callback); return id },
    cancelAnimationFrame(id) { frames.delete(id) },
  })
  const hook = useAccordionViewport(true, () => {})
  hook.panel.current = region
  const dispose = globalThis.__accordionEffects[0]()
  const flush = () => {
    const callbacks = [...frames.values()]
    frames.clear()
    for (const callback of callbacks) callback(performance.now())
  }
  const expectedHeight = () => {
    const top = Math.max(viewportTop, scrollerTop + clientTop)
    const bottom = Math.min(viewportTop + viewportHeight, scrollerTop + clientTop + scroller.clientHeight)
    return `${Math.max(0, bottom - top - 24 - headerHeight - 2)}px`
  }
  return { window, visualViewport, scroller, observer, dispose, flush, expectedHeight, get writes() { return writes }, get maxHeight() { return maxHeight }, get pendingFrames() { return frames.size } }
}

test('generated resize bursts update after observer delivery, coalesce, and stop on cleanup', t => {
  const names = ['__accordionEffects', 'window', 'document', 'ResizeObserver', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame']
  const previous = names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)])
  t.after(() => {
    for (const [name, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else delete globalThis[name]
    }
  })
  const geometry = fc.record({
    viewportHeight: fc.integer({ min: 80, max: 1200 }), viewportTop: fc.integer({ min: 0, max: 120 }),
    scrollerTop: fc.integer({ min: -100, max: 900 }), clientTop: fc.integer({ min: 0, max: 8 }),
    headerHeight: fc.integer({ min: 0, max: 120 }),
  })
  const bursts = fc.array(fc.array(fc.integer({ min: 0, max: 1400 }), { minLength: 1, maxLength: 8 }), { minLength: 1, maxLength: 8 })
  fc.assert(fc.property(geometry, bursts, fc.boolean(), (dimensions, changes, closeBeforeLastFrame) => {
    const h = fixture(dimensions)
    assert.deepEqual(h.observer.observed, [h.scroller])
    assert.equal(h.maxHeight, h.expectedHeight())
    h.flush() // The unrelated initial anchoring frame has no recorded anchor.
    for (const [index, burst] of changes.entries()) {
      const before = h.writes
      for (const height of burst) {
        h.scroller.clientHeight = height
        h.observer.deliver()
        assert.equal(h.writes, before, 'observer delivery must not synchronously write layout')
        assert.equal(h.pendingFrames, 1, 'a burst has at most one pending layout update')
      }
      if (closeBeforeLastFrame && index === changes.length - 1) {
        h.dispose()
        h.flush()
        assert.equal(h.writes, before, 'closing the panel cancels its queued layout update')
      } else {
        h.flush()
        assert.equal(h.writes, before + 1)
        assert.equal(h.maxHeight, h.expectedHeight(), 'the frame uses the latest dimensions')
      }
    }
    if (!closeBeforeLastFrame) h.dispose()
    assert.equal(h.observer.disconnected, true)
    assert.equal(h.pendingFrames, 0)
    assert.ok([...h.window.listeners.values()].every(listeners => listeners.size === 0))
    assert.ok([...h.visualViewport.listeners.values()].every(listeners => listeners.size === 0))
    const afterDispose = h.writes
    h.observer.deliver()
    h.window.dispatch('resize')
    h.visualViewport.dispatch('resize')
    h.flush()
    assert.equal(h.writes, afterDispose)
  }), { seed: 0xaa9afe1, numRuns: 250 })
})
