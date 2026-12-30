import { randomUUID } from 'node:crypto'
import type { IncomingCall, VoiceCallDelivery, VoiceCallDispatch, VoiceCallReceipt, VoiceCallRequest, VoiceCallService, VoiceCallSource, VoiceCallStatus } from '../types/call-invitation.js'
import { TtsProviderError } from './provider-error.js'

type Source = VoiceCallSource
type Listener = (call: IncomingCall | null, revoked?: string) => void
const RECONNECT_GRACE_MS = 15000
const PRESENCE_TTL_MS = 30000
const RECENT_INPUT_MS = 15000
const COOLDOWN_MS = 60000
const MAX_PENDING = 64
const MAX_RECORDS = 256
const MAX_DEDUPE = 2048
const DEDUPE_MS = 24 * 60 * 60 * 1000
const MAX_TTL_MS = DEDUPE_MS
const pendingStatus = (status: VoiceCallStatus) => status === 'queued' || status === 'ringing' || status === 'notifying'
interface Presence { visible: boolean; eligible: boolean; lastInput: number; expiresAt: number }
interface RecordEntry {
  call: IncomingCall
  opening: string
  owner?: string
  answer: Promise<VoiceCallReceipt>
  resolve: (receipt: VoiceCallReceipt) => void
  policy: VoiceCallDispatch
  delivery: VoiceCallDelivery
  deadline: number
  rang?: boolean
  finishedAt?: number
  notificationClaimed?: boolean
  notificationShown?: boolean
  /** HTTP uses live or persisted corpus authorization. */
  verifyTarget?: (sessionId: string) => Promise<boolean>
  checking?: boolean
  targetVerified?: boolean
}
interface Dedupe { entry: RecordEntry; until: number }
export interface VoiceCallOptions {
  isSessionIdle?: (sessionId: string) => boolean
  cooldownMs?: number
}
function reject(code: string, status = 409, message = code): never { throw new TtsProviderError(code, message, status) }
function receipt({ callId, status, expiresAt }: IncomingCall): VoiceCallReceipt { return { callId, status, expiresAt } }
function field(value: unknown, limit: number, name: string): string {
  if (typeof value !== 'string' || !value.trim() || value.length > limit) {
    reject('invalid-call', 400, `No call was placed. ${name} must be a non-empty string of at most ${limit} characters.`)
  }
  return value.trim()
}

export class VoiceCalls implements VoiceCallService {
  private active: RecordEntry | undefined
  private queueTimer: ReturnType<typeof setTimeout> | undefined
  private activeTimer: ReturnType<typeof setTimeout> | undefined
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined
  private disposed = false
  private pumping = false
  private readonly records = new Map<string, RecordEntry>()
  private readonly dedupe = new Map<string, Dedupe>()
  private readonly pending = new Set<RecordEntry>()
  private readonly clients = new Map<string, Listener>()
  private readonly busy = new Set<string>()
  private readonly presence = new Map<string, Presence>()
  private readonly cooldown = new Map<string, number>()
  constructor(
    readonly enabled: (source: Source) => boolean,
    private readonly check: () => void,
    private readonly isCallableSession: (sessionId: string) => boolean = () => true,
    private readonly options: VoiceCallOptions = {},
  ) {}
  subscribe(id: string, send: Listener) {
    this.clients.set(id, send)
    if (this.active?.owner === id) { clearTimeout(this.reconnectTimer); this.reconnectTimer = undefined }
    send(this.offering(id))
    this.update()
    return () => {
      if (this.clients.get(id) !== send) return
      this.clients.delete(id)
      this.busy.delete(id)
      this.presence.delete(id)
      const active = this.active
      if (active?.owner === id) {
        if (active.call.status === 'connected') {
          clearTimeout(this.reconnectTimer)
          this.reconnectTimer = setTimeout(() => { this.finish(active, 'ended'); this.update() }, RECONNECT_GRACE_MS)
        } else this.finish(active, 'failed')
      } else if (active && pendingStatus(active.call.status) && !this.clients.size) {
        // The client vanished rather than leaving the phone unanswered.
        this.finish(active, active.notificationShown ? 'reported' : 'cancelled')
      }
      this.update()
    }
  }
  private offering(client: string) {
    const entry = this.active
    if (!entry || (entry.call.status !== 'ringing' && entry.call.status !== 'notifying')) return null
    if (entry.policy.backgroundOnly && (this.presence.get(client)?.eligible !== true)) return null
    return { ...entry.call }
  }
  private notify() { for (const [id, send] of this.clients) send(this.offering(id)) }
  private hasClients(entry: RecordEntry) {
    return entry.policy.backgroundOnly ? [...this.presence.values()].some(value => value.eligible) : this.clients.size > 0
  }
  private stopActiveTimer() { clearTimeout(this.activeTimer); this.activeTimer = undefined }
  private prune(now: number) {
    for (const [id, data] of this.presence) {
      if (data.expiresAt > now) continue
      this.presence.delete(id)
      if (data.eligible && this.active?.policy.backgroundOnly && pendingStatus(this.active.call.status)) this.clients.get(id)?.(null)
    }
    for (const [key, item] of this.dedupe) if (item.until <= now && item.entry.finishedAt !== undefined) this.dedupe.delete(key)
    for (const [id, until] of this.cooldown) if (until <= now) this.cooldown.delete(id)
    if (this.records.size > MAX_RECORDS) {
      const retained = new Set([...this.dedupe.values()].map(item => item.entry.call.callId))
      if (this.records.size > MAX_RECORDS + retained.size) {
        for (const [id, entry] of this.records) {
          if (entry.finishedAt !== undefined && !retained.has(id)) this.records.delete(id)
          if (this.records.size <= MAX_RECORDS + retained.size) break
        }
      }
    }
  }
  private invalid(entry: RecordEntry): 'disabled' | 'invalid-session' | 'withdrawn' | undefined {
    if (!this.enabled(entry.call.source)) return 'disabled'
    if (!this.isCallableSession(entry.call.sessionId) && !entry.verifyTarget) return 'invalid-session'
    if (entry.policy.isRelevant) {
      try { if (!entry.policy.isRelevant()) return 'withdrawn' } catch { return 'withdrawn' }
    }
  }
  private backgroundUntil(entry: RecordEntry, now: number): number {
    if (!entry.policy.backgroundOnly) return 0
    let visibleUntil = 0, recentUntil = 0
    for (const value of this.presence.values()) {
      if (value.eligible && value.visible) visibleUntil = Math.max(visibleUntil, value.expiresAt)
      if (value.lastInput + RECENT_INPUT_MS > now) recentUntil = Math.max(recentUntil, value.lastInput + RECENT_INPUT_MS)
    }
    return visibleUntil || recentUntil
  }
  private checkActive(now: number) {
    const entry = this.active
    if (!entry) return
    // Session disposal and settings revoke even a connected call; a handled item
    // after successful connection is not a reason to hang up the conversation.
    const invalid = this.invalid(entry)
    const offering = pendingStatus(entry.call.status)
    const detail = invalid === 'withdrawn' && entry.call.status === 'connected' && entry.call.source !== 'http' ? undefined : invalid
    if (detail) {
      this.finish(entry, entry.call.status === 'connected' ? 'ended' : 'cancelled', true)
    } else if (offering) {
      if (this.backgroundUntil(entry, now)) this.finish(entry, entry.notificationShown ? 'reported' : 'suppressed')
      else if (!this.hasClients(entry)) this.finish(entry, entry.notificationShown ? 'reported' : 'cancelled')
    }
  }
  private startOffering(entry: RecordEntry, now: number) {
    this.pending.delete(entry)
    this.active = entry
    entry.call.status = entry.delivery === 'notify' ? 'notifying' : 'ringing'
    entry.call.expiresAt = Math.min(entry.deadline, now + (entry.policy.timeout ?? 30) * 1000)
    this.activeTimer = setTimeout(() => {
      const at = Date.now()
      this.prune(at)
      this.checkActive(at)
      if (this.active === entry) this.finishUnanswered(entry)
      this.update()
    }, entry.call.expiresAt - now)
    this.notify()
  }
  private finishUnanswered(entry: RecordEntry) {
    if (entry.rang) this.finish(entry, 'missed')
    else if (entry.notificationShown) this.finish(entry, 'reported')
    else this.finish(entry, 'expired')
  }
  update() {
    if (this.disposed || this.pumping) return
    this.pumping = true
    try {
      clearTimeout(this.queueTimer)
      this.queueTimer = undefined
      const now = Date.now()
      this.prune(now)
      this.checkActive(now)
      let next = this.active?.policy.backgroundOnly && pendingStatus(this.active.call.status)
        ? Math.min(Infinity, ...[...this.presence.values()].map(item => item.expiresAt)) : Infinity
      let verifyingOffer = false
      const candidates = [...this.pending].sort((a, b) => Number(b.policy.priority === 'waiting') - Number(a.policy.priority === 'waiting'))
      for (const entry of candidates) {
        if (this.invalid(entry)) { this.finish(entry, 'cancelled'); continue }
        const background = this.backgroundUntil(entry, now)
        if (entry.deadline <= now) {
          if (background) this.finish(entry, 'suppressed')
          else if (!this.hasClients(entry)) this.finish(entry, 'offline')
          else this.finish(entry, 'expired')
          continue
        }
        const cooldown = entry.policy.backgroundOnly && entry.policy.priority !== 'waiting' ? this.cooldown.get(entry.call.sessionId) ?? 0 : 0
        const earliest = Math.max(entry.policy.notBefore ?? 0, background, cooldown)
        next = Math.min(next, entry.deadline)
        if (earliest > now) { next = Math.min(next, earliest); continue }
        if (entry.policy.waitForIdle && this.options.isSessionIdle?.(entry.call.sessionId) === false) continue
        if (verifyingOffer || this.active || this.busy.size || !this.hasClients(entry)) continue
        if (entry.verifyTarget && !entry.targetVerified) {
          verifyingOffer = true
          if (!entry.checking) {
            entry.checking = true
            void Promise.resolve().then(() => entry.verifyTarget?.(entry.call.sessionId)).catch(() => false).then(valid => {
              if (entry.call.status !== 'queued') return
              entry.checking = false
              if (valid && !this.active && !this.busy.size && this.clients.size) entry.targetVerified = true
              else if (valid) return
              else this.finish(entry, 'cancelled')
              this.update()
            })
          }
          continue
        }
        if (entry.delivery === 'ring') {
          try { this.check() } catch { this.finish(entry, 'failed'); continue }
        }
        delete entry.targetVerified
        this.startOffering(entry, now)
        if (entry.policy.backgroundOnly) next = Math.min(next, ...[...this.presence.values()].map(item => item.expiresAt))
      }
      if (next !== Infinity && (this.pending.size || (this.active?.policy.backgroundOnly && pendingStatus(this.active.call.status)))) {
        this.queueTimer = setTimeout(() => this.update(), Math.max(1, next - now))
      }
    } finally { this.pumping = false }
  }
  dispose() {
    this.disposed = true
    clearTimeout(this.queueTimer)
    if (this.active) this.finish(this.active, this.active.call.status === 'connected' ? 'ended' : 'cancelled', true)
    for (const entry of this.pending) this.finish(entry, 'cancelled')
    this.clients.clear(); this.records.clear(); this.dedupe.clear(); this.busy.clear()
    this.presence.clear(); this.cooldown.clear()
  }

  invite(input: VoiceCallRequest, source: Source = 'plugin', authority?: { verifyTarget: NonNullable<RecordEntry['verifyTarget']>; isRelevant: () => boolean }): VoiceCallReceipt {
    const { requestId, mode, ...request } = input
    if (mode !== undefined && mode !== 'ring' && mode !== 'notify') reject('invalid-call-mode', 400, 'No call was placed. Use "ring" or "notify" for mode.')
    return receipt(this.create({ ...request, source, ttl: 120000, ...(mode ? { delivery: mode } : {}),
      ...(requestId === undefined ? {} : { dedupeKey: requestId }), ...(authority ? { isRelevant: authority.isRelevant } : {}) }, true, authority?.verifyTarget).call)
  }
  dispatch(input: VoiceCallDispatch): VoiceCallReceipt { return receipt(this.create(input, false).call) }

  private create(input: VoiceCallDispatch, direct: boolean, verifyTarget?: RecordEntry['verifyTarget']): RecordEntry {
    const { source } = input
    if (this.disposed || !this.enabled(source)) reject('calls-disabled', 403)
    const sessionId = field(input.sessionId, 256, 'sessionId')
    if (!this.isCallableSession(sessionId) && !verifyTarget) reject('invalid-session', 404)
    const reason = field(input.reason, 120, 'reason')
    const delivery = input.delivery ?? 'ring'
    const suppliedOpening = input.opening === undefined ? reason : field(input.opening, 500, 'opening')
    const opening = delivery === 'notify' ? suppliedOpening.split(/[\r\n\u0085\u2028\u2029]+/u).find(line => line.trim())?.trim() ?? reason : suppliedOpening
    const timeout = input.timeout === undefined ? 30 : input.timeout
    if (!Number.isInteger(timeout) || timeout < 5 || timeout > 60) reject('invalid-timeout', 400, 'No call was placed. Set timeout to a whole number of seconds from 5 to 60.')
    if (!Number.isSafeInteger(input.ttl) || input.ttl <= 0 || input.ttl > MAX_TTL_MS) reject('invalid-ttl', 400)
    const key = input.dedupeKey === undefined ? undefined : JSON.stringify([source, sessionId, field(input.dedupeKey, 256, direct ? 'requestId' : 'dedupeKey')])
    const now = Date.now()
    this.prune(now)
    if (key) {
      const old = this.dedupe.get(key)
      if (old) return old.entry
      if (this.dedupe.size >= MAX_DEDUPE) reject('call-queue-full', 503)
    }
    if (direct && !this.clients.size) reject('offline', 503)
    if (direct && delivery === 'ring') { try { this.check() } catch { reject('unavailable', 503) } }
    if (this.pending.size >= MAX_PENDING) reject('call-queue-full', 503)
    const call: IncomingCall = { callId: randomUUID(), status: 'queued', sessionId, reason, source, expiresAt: now + input.ttl,
      ...(delivery === 'notify' ? { delivery } : {}) }
    const { promise, resolve } = Promise.withResolvers<VoiceCallReceipt>()
    const entry: RecordEntry = { call, opening, answer: promise, resolve, policy: { ...input, timeout }, delivery,
      deadline: call.expiresAt, ...(verifyTarget ? { verifyTarget } : {}) }
    if (verifyTarget && !this.pending.size && !this.active && !this.busy.size) entry.targetVerified = true
    if (key) this.dedupe.set(key, { entry, until: now + Math.max(DEDUPE_MS, input.ttl) })
    this.records.set(call.callId, entry)
    this.pending.add(entry)
    this.update()
    return entry
  }
  private lookup(id: string, source?: Source) {
    const entry = this.records.get(id)
    if (!entry || (source && source !== entry.call.source)) reject('call-not-found', 404)
    return entry
  }
  targetForClient(client: string, id: string) {
    if (!this.clients.has(client)) reject('client-offline')
    return this.active?.call.callId === id ? this.active.call.sessionId : undefined
  }
  get(id: string, source?: Source) { return receipt(this.lookup(id, source).call) }
  cancel(id: string, source?: Source) {
    const entry = this.lookup(id, source)
    if (!pendingStatus(entry.call.status)) reject('call-not-ringing')
    this.finish(entry, 'cancelled')
    this.update()
    return receipt(entry.call)
  }
  async waitForAnswer(id: string, signal?: AbortSignal, source?: Source) {
    const entry = this.lookup(id, source)
    const abort = () => { if (pendingStatus(entry.call.status)) { this.finish(entry, 'cancelled'); this.update() } }
    signal?.addEventListener('abort', abort, { once: true })
    if (signal?.aborted) abort()
    try { return await entry.answer } finally { signal?.removeEventListener('abort', abort) }
  }
  private finish(entry: RecordEntry, status: VoiceCallStatus, revoke = false) {
    if (entry.finishedAt !== undefined) return
    const active = this.active === entry
    if (active) {
      this.stopActiveTimer()
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = undefined
      this.active = undefined
    }
    this.pending.delete(entry)
    entry.finishedAt = Date.now()
    entry.call.status = status
    if ((entry.rang || entry.notificationShown) && entry.policy.backgroundOnly) {
      this.cooldown.set(entry.call.sessionId, entry.finishedAt + (this.options.cooldownMs ?? COOLDOWN_MS))
    }
    entry.opening = ''
    delete entry.policy.isRelevant
    delete entry.verifyTarget
    entry.resolve(receipt(entry.call))
    if (active) {
      this.notify()
      if (revoke && entry.owner) this.clients.get(entry.owner)?.(null, entry.call.callId)
    }
  }
  invalidateSession(sessionId: string) {
    for (const entry of this.pending) if (entry.call.sessionId === sessionId) this.finish(entry, 'cancelled')
    const entry = this.active
    if (entry?.call.sessionId === sessionId) this.finish(entry, entry.call.status === 'connected' ? 'ended' : 'cancelled', true)
    this.update()
  }
  reportPresence(client: string, data: { visible: boolean; eligible: boolean; interacted?: boolean }) {
    if (!this.clients.has(client)) reject('client-offline')
    const now = Date.now()
    const active = this.active
    const before = this.offering(client)?.callId
    this.presence.set(client, { visible: data.visible, eligible: data.eligible,
      lastInput: data.interacted ? now : this.presence.get(client)?.lastInput ?? -Infinity, expiresAt: now + PRESENCE_TTL_MS })
    this.update()
    const after = this.offering(client)
    if (before !== after?.callId && active === this.active && active?.policy.backgroundOnly) this.clients.get(client)?.(after)
    return { ok: true }
  }

  // Only a live, authenticated UI connection may claim an invitation.
  control(client: string, id: string, action: string) {
    if (!this.clients.has(client)) reject('client-offline')
    if (action === 'busy' || action === 'idle') {
      if (action === 'idle') this.busy.delete(client)
      else {
        this.busy.add(client)
        if (this.active && pendingStatus(this.active.call.status)) this.finish(this.active, 'cancelled')
      }
      this.update()
      return { ok: true }
    }
    this.update()
    const entry = this.active
    if (!entry || id !== entry.call.callId) reject('call-expired')
    if (pendingStatus(entry.call.status)) {
      if (entry.policy.backgroundOnly && this.presence.get(client)?.eligible !== true) reject('client-ineligible', 403)
      if (Date.now() >= entry.call.expiresAt) {
        this.finishUnanswered(entry)
        this.update()
        reject('call-expired')
      }
      if (action === 'rang' && entry.call.status === 'ringing') {
        entry.rang = true
        return { ok: true }
      }
      if (action === 'notify' && entry.call.status === 'notifying') {
        if (entry.notificationClaimed) return { ok: true }
        entry.notificationClaimed = true
        return { ok: true, opening: entry.opening }
      }
      if (action === 'notified' && entry.call.status === 'notifying') {
        if (!entry.notificationShown) {
          entry.notificationShown = true
          entry.resolve({ ...receipt(entry.call), status: 'reported' })
        }
        return { ok: true }
      }
      if (action === 'decline') this.finish(entry, 'declined')
      else if (action === 'accept' && !this.busy.size) {
        try { this.check() } catch { reject('unavailable', 503) }
        entry.owner = client
        entry.call.status = 'connecting'
        this.stopActiveTimer()
        this.activeTimer = setTimeout(() => { this.finish(entry, 'failed', true); this.update() }, 30000)
        this.notify()
        return { ...receipt(entry.call), opening: entry.delivery === 'notify' && entry.notificationClaimed ? '' : entry.opening }
      } else reject('invalid-action', 400)
    } else {
      if (entry.owner !== client) reject('already-answered')
      if (action === 'connected' && entry.call.status === 'connecting') {
        this.stopActiveTimer()
        entry.call.status = 'connected'
        entry.resolve(receipt(entry.call))
      } else if (action === 'end') this.finish(entry, entry.call.status === 'connected' ? 'ended' : 'failed')
      else reject('invalid-action', 400)
    }
    this.update()
    return receipt(entry.call)
  }
}
