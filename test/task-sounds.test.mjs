import assert from 'node:assert/strict'
import test from 'node:test'
import './support/host-fixtures.mjs'

const { installTaskSoundWatcher } = await import('../src/client/sound-effects/task-watcher.ts')

const snapshots = {
  '0.4.0': placements => ({
    pendingSubmissions: placements.map(placement => ({ placement })),
  }),
  '0.4.1': placements => ({
    inbox: {
      queue: placements.filter(p => p === 'queued'),
      steering: placements.filter(p => p === 'steering'),
      admitting: placements.filter(p => p === 'transcript'),
    },
  }),
}

for (const [version, inputs] of Object.entries(snapshots)) {
  test(`DSH ${version} task sounds ignore admitted inputs and count only newly queued or steering inputs`, () => {
    let state = { running: false, ...inputs(['queued']) }
    let turn
    const listeners = new Set()
    const subscribe = fn => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    }
    const session = { getSnapshot: () => state, subscribe }
    const chat = {
      getSnapshot: () => turn && { timeline: { turnOrder: [1], turns: new Map([[1, turn]]) } },
      subscribe,
    }
    const list = {
      getSnapshot: () => ({ phase: 'ready', byId: { a: { id: 'a', retainedBy: { mainView: 1 } } } }),
      subscribe,
    }
    const ctx = {
      sessions: { list, binding: () => ({ session }) },
      uiConversation: { binding: () => ({ target: () => chat }) },
    }
    const sounds = []
    const stop = installTaskSoundWatcher(ctx, { play: cue => sounds.push(cue) }, () => ({ enabled: true, taskSounds: true }))
    const update = (running, ...placements) => {
      state = { running, ...inputs(placements) }
      for (const listener of listeners) listener()
    }
    update(false, 'queued')
    update(false)
    turn = { turn: 1, status: 'open' }
    update(true, 'transcript')
    assert.deepEqual(sounds, ['start'])
    update(true, 'queued')
    update(true, 'queued', 'steering')
    update(true, 'queued', 'steering')
    update(true, 'queued', 'transcript')
    turn = { turn: 1, end: { data: { reason: { kind: 'completed' } } } }
    update(false)
    assert.deepEqual(sounds, ['start', 'queued', 'queued', 'complete'])
    stop()
    assert.equal(listeners.size, 0)
  })
}
