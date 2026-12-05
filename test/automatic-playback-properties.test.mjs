import assert from 'node:assert/strict'
import test from 'node:test'
import fc from 'fast-check'
import { loadClientModule } from './helpers/client-modules.mjs'

const { PlaybackController } = await loadClientModule('src/client/playback/playback-controller.ts')
const { automaticAssistantMessageId, messageTime } = await loadClientModule('src/client/conversation/message-text.ts')
const { AutomaticReading } = await loadClientModule('src/client/conversation/automatic-reading.ts')
const identifierPart = fc.array(fc.constantFrom('a', 'b', '0', '-', '_'), { minLength: 1, maxLength: 8 }).map(parts => parts.join(''))

function chat(turn, messageId, completed, time) {
  const message = { kind: 'assistant', turn, step: 0, messageId, time, blocks: [{ kind: 'text', text: 'answer' }] }
  const location = { turn, end: completed ? { data: { reason: { kind: 'completed' } } } : undefined }
  const tail = { kind: 'turn-tail', data: { closing: { finalNode: message } } }
  return {
    timeline: { turnOrder: [turn], turns: new Map([[turn, location]]) },
    legacy: { nodes: [message], partial: null },
    nodes: new Map([['tail', tail]]), locations: { getTurn: () => ['tail'] },
  }
}

test('generated historical and mid-run messages do not claim automatic playback', () => {
  const messages = fc.uniqueArray(identifierPart, { minLength: 2, maxLength: 8 })
  fc.assert(fc.property(identifierPart, messages, (session, history) => {
    const playback = new PlaybackController()
    try {
      playback.activateSession(session)
      for (const message of history) {
        playback.observeSession(session, false, message, false, { chat: 1, observed: null })
        assert.equal(playback.claimAutomaticPlayback(session, message), false)
      }
      playback.observeSession(session, true, history[0], true, { chat: 1, observed: 1 })
      playback.observeSession(session, false, history[1], true, { chat: 1, observed: 1 })
      assert.equal(playback.claimAutomaticPlayback(session, history[1]), false, 'attaching mid-run must not replay that turn')
      playback.observeSession(session, true, history[1], false, { chat: 1, observed: 2 })
      for (const message of history) assert.equal(playback.claimAutomaticPlayback(session, message), false)
      playback.observeSession(session, false, history[0], false, { chat: 2, observed: 2 })
      assert.equal(playback.claimAutomaticPlayback(session, history[1]), false, 'an older message is not the completed reply')
      assert.equal(playback.claimAutomaticPlayback(session, history[0]), true)
      for (const message of history) assert.equal(playback.claimAutomaticPlayback(session, message), false)
    } finally { playback.dispose() }
  }), { seed: 0xc689e10, numRuns: 250 })
})

test('generated distinct session and message pairs cannot alias in automatic playback deduplication', () => {
  fc.assert(fc.property(identifierPart, identifierPart, identifierPart, (first, middle, last) => {
    const firstSession = `${first}:${middle}`, firstMessage = last
    const secondSession = first, secondMessage = `${middle}:${last}`
    const playback = new PlaybackController()
    try {
      playback.activateSession(firstSession)
      playback.observeSession(firstSession, true, null, false, { chat: 1, observed: 1 })
      playback.observeSession(firstSession, false, firstMessage, false, { chat: 1, observed: 1 })
      assert.equal(playback.claimAutomaticPlayback(firstSession, firstMessage), true)
      assert.equal(playback.claimAutomaticPlayback(firstSession, firstMessage), false)
      playback.activateSession(secondSession)
      playback.observeSession(secondSession, true, null, false, { chat: 1, observed: 1 })
      playback.observeSession(secondSession, false, firstMessage, false, { chat: 1, observed: 1 })
      assert.equal(playback.claimAutomaticPlayback(secondSession, firstMessage), true, 'the same message ID in a different session is independent')
      playback.observeSession(secondSession, true, null, false, { chat: 2, observed: 2 })
      playback.observeSession(secondSession, false, secondMessage, false, { chat: 2, observed: 2 })
      assert.equal(playback.claimAutomaticPlayback(firstSession, firstMessage), false, 'an inactive session cannot claim playback')
      assert.equal(playback.claimAutomaticPlayback(secondSession, secondMessage), true, 'different session and message pairs each play once')
      assert.equal(playback.claimAutomaticPlayback(secondSession, secondMessage), false)
    } finally { playback.dispose() }
  }), { seed: 0x51b748c, numRuns: 250 })
})

test('generated delayed chat snapshots cannot make an earlier reply claim a new turn', () => {
  const messages = fc.uniqueArray(identifierPart, { minLength: 2, maxLength: 2 })
  fc.assert(fc.property(identifierPart, messages, fc.constantFrom('all', 'final'), (session, [oldMessage, newMessage], mode) => {
    const playback = new PlaybackController()
    try {
      playback.activateSession(session)
      const oldChat = chat(1, oldMessage, true, playback.autoPlayArmedAt + 1)
      const openChat = chat(2, newMessage, false, playback.autoPlayArmedAt + 2)
      const completedChat = chat(2, newMessage, true, playback.autoPlayArmedAt + 2)
      const observe = (running, snapshot, observed) => playback.observeSession(session, running, automaticAssistantMessageId(snapshot, mode), false,
        { chat: snapshot.timeline.turnOrder[0], observed })
      assert.equal(messageTime(oldChat.legacy, oldMessage) >= playback.autoPlayArmedAt, true)
      observe(false, oldChat, null)
      // The session may start and finish before its separate chat snapshot advances.
      observe(true, oldChat, 2)
      observe(false, oldChat, 2)
      assert.equal(playback.claimAutomaticPlayback(session, oldMessage), false, 'a stale completed chat is not the new turn')
      observe(false, openChat, 2)
      assert.equal(playback.claimAutomaticPlayback(session, oldMessage), false)
      observe(false, completedChat, 2)
      assert.equal(playback.claimAutomaticPlayback(session, newMessage), true)
      assert.equal(playback.claimAutomaticPlayback(session, newMessage), false)
    } finally { playback.dispose() }
  }), { seed: 0xdc5f4c2, numRuns: 250 })
})

test('generated reading-mode changes block the current turn and allow a later reply', () => {
  const messages = fc.uniqueArray(identifierPart, { minLength: 3, maxLength: 3 })
  fc.assert(fc.property(identifierPart, messages, (session, [oldFinal, oldLast, newMessage]) => {
    const playback = new PlaybackController()
    try {
      playback.activateSession(session)
      const reading = new AutomaticReading()
      const oldChat = chat(5, oldFinal, true, playback.autoPlayArmedAt + 1)
      oldChat.legacy.nodes.push({ ...oldChat.legacy.nodes[0], messageId: oldLast, step: 1 })
      const nextChat = chat(6, newMessage, true, playback.autoPlayArmedAt + 2)
      assert.equal(automaticAssistantMessageId(oldChat, 'final'), oldFinal)
      assert.equal(automaticAssistantMessageId(oldChat, 'all'), oldLast)
      reading.update('final', () => {}, () => playback.resetAutomaticPlayback())
      playback.observeSession(session, false, automaticAssistantMessageId(oldChat, 'final'), false, { chat: 5, observed: null })
      reading.observe(session, true)
      playback.observeSession(session, true, automaticAssistantMessageId(oldChat, 'final'), false, { chat: 5, observed: 5 })
      reading.update('all', () => {}, () => playback.resetAutomaticPlayback())
      assert.equal(reading.allowed(session), false)
      playback.observeSession(session, reading.allowed(session), automaticAssistantMessageId(oldChat, 'all'), false, { chat: 5, observed: 5 })
      assert.equal(playback.claimAutomaticPlayback(session, oldLast), false, 'the changed mode cannot replay the active turn')
      reading.observe(session, false)
      reading.observe(session, true)
      assert.equal(reading.allowed(session), true)
      playback.observeSession(session, true, null, false, { chat: 6, observed: 6 })
      playback.observeSession(session, false, automaticAssistantMessageId(nextChat, 'all'), false, { chat: 6, observed: 6 })
      assert.equal(playback.claimAutomaticPlayback(session, newMessage), true)
    } finally { playback.dispose() }
  }), { seed: 0x75c6823, numRuns: 250 })
})

test('a temporarily absent current reply cannot leave a claimable stale reply', () => {
  const messages = fc.uniqueArray(identifierPart, { minLength: 2, maxLength: 2 })
  fc.assert(fc.property(identifierPart, messages, fc.constantFrom('all', 'final'), fc.boolean(), (session, [oldMessage, newMessage], mode, openBeforeRun) => {
    const playback = new PlaybackController()
    try {
      playback.activateSession(session)
      const oldChat = chat(1, oldMessage, true, playback.autoPlayArmedAt + 1)
      const openChat = chat(2, newMessage, false, playback.autoPlayArmedAt + 2)
      const completedChat = chat(2, newMessage, true, playback.autoPlayArmedAt + 2)
      const observe = (running, snapshot, observed) => playback.observeSession(session, running, automaticAssistantMessageId(snapshot, mode), false,
        { chat: snapshot.timeline.turnOrder[0], observed })
      observe(false, oldChat, null)
      if (openBeforeRun) observe(false, openChat, 2)
      observe(true, openBeforeRun ? openChat : oldChat, 2)
      observe(true, completedChat, 2)
      observe(false, completedChat, 2)
      // A transient loss of the current reply invalidates a queued claim until it returns.
      observe(false, openChat, 2)
      assert.equal(playback.claimAutomaticPlayback(session, newMessage), false)
      observe(false, completedChat, 2)
      assert.equal(playback.claimAutomaticPlayback(session, newMessage), true)
      assert.equal(playback.claimAutomaticPlayback(session, newMessage), false)
    } finally { playback.dispose() }
  }), { seed: 0xb0b85fe, numRuns: 250 })
})

test('generated older chat snapshots do not roll back the next turn baseline', () => {
  const messages = fc.uniqueArray(identifierPart, { minLength: 3, maxLength: 3 })
  fc.assert(fc.property(identifierPart, messages, (session, [first, second, third]) => {
    const playback = new PlaybackController()
    try {
      playback.activateSession(session)
      const firstChat = chat(1, first, true, playback.autoPlayArmedAt + 1)
      const secondChat = chat(2, second, true, playback.autoPlayArmedAt + 2)
      const thirdChat = chat(3, third, true, playback.autoPlayArmedAt + 3)
      const observe = (running, snapshot, observed) => playback.observeSession(session, running, automaticAssistantMessageId(snapshot, 'all'), false,
        { chat: snapshot.timeline.turnOrder[0], observed })
      observe(false, firstChat, null)
      observe(true, firstChat, 2)
      observe(false, secondChat, 2)
      // The eligible second reply is not claimed before an older snapshot arrives.
      observe(false, firstChat, 2)
      observe(true, firstChat, 3)
      observe(false, secondChat, 3)
      assert.equal(playback.claimAutomaticPlayback(session, second), false, 'a previous turn remains historical after snapshot rollback')
      observe(false, thirdChat, 3)
      assert.equal(playback.claimAutomaticPlayback(session, third), true)
    } finally { playback.dispose() }
  }), { seed: 0x2c689e1, numRuns: 250 })
})

test('generated chat and session arrival orders allow a completed new reply once', () => {
  const messages = fc.uniqueArray(identifierPart, { minLength: 2, maxLength: 2 })
  const orders = fc.constantFrom('open-before-run', 'complete-before-run', 'complete-during-run', 'complete-after-run')
  fc.assert(fc.property(identifierPart, messages, fc.constantFrom('all', 'final'), orders, (session, [oldMessage, newMessage], mode, order) => {
    const playback = new PlaybackController()
    try {
      playback.activateSession(session)
      const oldChat = chat(1, oldMessage, true, playback.autoPlayArmedAt + 1)
      const openChat = chat(2, newMessage, false, playback.autoPlayArmedAt + 2)
      const completedChat = chat(2, newMessage, true, playback.autoPlayArmedAt + 2)
      const observe = (running, snapshot, observed) => playback.observeSession(session, running, automaticAssistantMessageId(snapshot, mode), false,
        { chat: snapshot.timeline.turnOrder[0], observed })
      observe(false, oldChat, null)
      if (order === 'open-before-run') observe(false, openChat, 2)
      if (order === 'complete-before-run') observe(false, completedChat, 2)
      observe(true, order === 'complete-before-run' ? completedChat : openChat, order === 'complete-after-run' ? null : 2)
      if (order === 'complete-during-run') observe(true, completedChat, 2)
      observe(false, order === 'complete-during-run' || order === 'complete-before-run' ? completedChat : openChat, order === 'complete-after-run' ? null : 2)
      if (order !== 'complete-during-run' && order !== 'complete-before-run') observe(false, completedChat, 2)
      assert.equal(playback.claimAutomaticPlayback(session, newMessage), true)
      assert.equal(playback.claimAutomaticPlayback(session, newMessage), false)
    } finally { playback.dispose() }
  }), { seed: 0xdc5f4c2, numRuns: 250 })
})

test('a new turn observed before its running status is not assigned to an unclaimed previous run', () => {
  const messages = fc.uniqueArray(identifierPart, { minLength: 2, maxLength: 2 })
  fc.assert(fc.property(identifierPart, messages, (session, [previous, current]) => {
    const playback = new PlaybackController()
    try {
      playback.activateSession(session)
      playback.observeSession(session, true, null, false, { chat: 1, observed: 1 })
      playback.observeSession(session, false, previous, false, { chat: 1, observed: 1 })
      // The previous reply remains unclaimed when the next open turn arrives.
      playback.observeSession(session, false, previous, false, { chat: 1, observed: 2 })
      playback.observeSession(session, true, previous, false, { chat: 1, observed: 2 })
      playback.observeSession(session, false, current, false, { chat: 2, observed: 2 })
      assert.equal(playback.claimAutomaticPlayback(session, previous), false)
      assert.equal(playback.claimAutomaticPlayback(session, current), true)
    } finally { playback.dispose() }
  }), { seed: 0x2a31ce2, numRuns: 250 })
})

test('a later turn observed during one continuously running session survives coalesced renders', () => {
  const messages = fc.uniqueArray(identifierPart, { minLength: 2, maxLength: 2 })
  fc.assert(fc.property(identifierPart, messages, (session, [first, final]) => {
    const playback = new PlaybackController()
    try {
      playback.activateSession(session)
      playback.observeSession(session, true, null, false, { chat: 1, observed: 1, duringRun: true })
      // Turn 2 starts while the same session is running, but React sees it only after the run ends.
      playback.observeSession(session, false, final, false, { chat: 2, observed: 2, duringRun: true })
      assert.equal(playback.claimAutomaticPlayback(session, first), false)
      assert.equal(playback.claimAutomaticPlayback(session, final), true)
    } finally { playback.dispose() }
  }), { seed: 0x2a31ce3, numRuns: 250 })
})

test('disarming automatic playback mid-run does not promote the active turn into completed automatic playback', () => {
  fc.assert(fc.property(identifierPart, identifierPart, identifierPart, (session, blockedMsg, nextMsg) => {
    const playback = new PlaybackController()
    try {
      playback.activateSession(session)
      playback.observeSession(session, true, null, false, { chat: 1, observed: 1, armed: true })
      // User switches provider/voice mid-run before completion.
      playback.observeSession(session, true, null, false, { chat: 1, observed: 1, armed: false })
      playback.observeSession(session, false, blockedMsg, false, { chat: 1, observed: 1, armed: true })
      assert.equal(playback.claimAutomaticPlayback(session, blockedMsg), false)
      // A subsequent normal turn still plays automatically.
      playback.observeSession(session, true, blockedMsg, false, { chat: 1, observed: 2, armed: true })
      playback.observeSession(session, false, nextMsg, false, { chat: 2, observed: 2, armed: true })
      assert.equal(playback.claimAutomaticPlayback(session, nextMsg), true)
    } finally { playback.dispose() }
  }), { seed: 0x2a31ce4, numRuns: 200 })
})
