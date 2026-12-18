import { randomUUID } from 'node:crypto'
import type { IncomingCall, VoiceCallReceipt, VoiceCallRequest, VoiceCallService, VoiceCallStatus } from '../types/call-invitation.js'
import { TtsProviderError } from './provider-error.js'

type Source = IncomingCall['source']
type Listener = (call: IncomingCall | null, revoked?: string) => void
const RECONNECT_GRACE_MS = 15000
interface RecordEntry {
  call: IncomingCall
  opening: string
  requestId?: string
  owner?: string
  answer: Promise<VoiceCallReceipt>
  resolve: (receipt: VoiceCallReceipt) => void
}
function reject(code: string, status = 409): never { throw new TtsProviderError(code, code, status) }
function receipt({ callId, status, expiresAt }: IncomingCall): VoiceCallReceipt { return { callId, status, expiresAt } }
function field(value: unknown, limit: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > limit) reject('invalid-call', 400)
  return value.trim()
}

export class VoiceCalls implements VoiceCallService {
  private active?: RecordEntry | undefined
  private timer?: ReturnType<typeof setTimeout>
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined
  private readonly records = new Map<string, RecordEntry>()
  private readonly clients = new Map<string, Listener>()
  private readonly busy = new Set<string>()
  constructor(
    readonly enabled: (source: Source) => boolean,
    private readonly check: () => void,
    private readonly isCallableSession: (sessionId: string) => boolean = () => true,
  ) {}

  subscribe(id: string, send: Listener) {
    this.clients.set(id, send)
    if (this.active?.owner === id) { clearTimeout(this.reconnectTimer); this.reconnectTimer = undefined }
    send(this.ringing())
    return () => {
      if (this.clients.get(id) !== send) return
      this.clients.delete(id)
      this.busy.delete(id)
      const active = this.active
      if (!active) return
      if (active.owner === id) {
        if (active.call.status === 'connected') {
          clearTimeout(this.reconnectTimer)
          this.reconnectTimer = setTimeout(() => { this.reconnectTimer = undefined; this.finish('ended') }, RECONNECT_GRACE_MS)
        } else this.finish('failed')
      } else if (active.call.status === 'ringing' && this.clients.size === 0) this.finish('cancelled')
    }
  }
  private ringing() { return this.active?.call.status === 'ringing' ? { ...this.active.call } : null }
  private notify() { for (const send of this.clients.values()) send(this.ringing()) }
  update() {
    if (this.active && !this.enabled(this.active.call.source)) {
      const { owner, call } = this.active
      this.finish(call.status === 'connected' ? 'ended' : 'cancelled')
      if (owner) this.clients.get(owner)?.(null, call.callId)
    }
  }
  dispose() { if (this.active) this.finish('cancelled'); this.clients.clear(); this.records.clear(); this.busy.clear() }

  private connect(client: string, entry: RecordEntry) {
    entry.owner = client
    entry.call.status = 'connecting'
    clearTimeout(this.timer)
    this.timer = setTimeout(() => this.finish('failed'), 30000)
    this.notify()
    return { ...receipt(entry.call), opening: entry.opening }
  }

  invite(input: VoiceCallRequest, source: Source = 'plugin'): VoiceCallReceipt {
    return receipt(this.create(input, source).call)
  }

  private create(input: VoiceCallRequest, source: Source): RecordEntry {
    if (!this.enabled(source)) reject('calls-disabled', 403)
    const sessionId = field(input.sessionId, 256)
    if (!this.isCallableSession(sessionId)) reject('invalid-session', 404)
    const reason = field(input.reason, 120)
    const opening = input.opening === undefined ? reason : field(input.opening, 500)
    const timeout = input.timeout === undefined ? 30 : input.timeout
    if (!Number.isInteger(timeout) || timeout < 5 || timeout > 60) reject('invalid-timeout', 400)
    const requestId = input.requestId === undefined ? undefined : field(input.requestId, 128)
    if (requestId) {
      for (const record of this.records.values()) {
        if (record.requestId === requestId && record.call.source === source && record.call.sessionId === sessionId) return record
      }
    }
    if (this.active || this.busy.size) reject('busy')
    if (!this.clients.size) reject('offline', 503)
    try { this.check() } catch { reject('unavailable', 503) }
    const call: IncomingCall = { callId: randomUUID(), status: 'ringing', sessionId, reason, source, expiresAt: Date.now() + timeout * 1000 }
    const { promise, resolve } = Promise.withResolvers<VoiceCallReceipt>()
    this.active = { call, opening, ...(requestId ? { requestId } : {}), answer: promise, resolve }
    this.records.set(call.callId, this.active)
    if (this.records.size > 100) this.records.delete(this.records.keys().next().value!)
    this.timer = setTimeout(() => this.finish('missed'), timeout * 1000)
    this.notify()
    return this.active
  }
  private lookup(id: string, source?: Source) {
    const entry = this.records.get(id)
    if (!entry || (source && source !== entry.call.source)) reject('call-not-found', 404)
    return entry
  }
  get(id: string, source?: Source) { return receipt(this.lookup(id, source).call) }
  cancel(id: string, source?: Source) {
    const entry = this.lookup(id, source)
    if (entry.call.status !== 'ringing') reject('call-not-ringing')
    this.finish('cancelled')
    return receipt(entry.call)
  }
  async waitForAnswer(id: string, signal?: AbortSignal, source?: Source) {
    const entry = this.lookup(id, source)
    const abort = () => { if (entry.call.status === 'ringing') this.finish('cancelled') }
    signal?.addEventListener('abort', abort, { once: true })
    if (signal?.aborted) abort()
    try { return await entry.answer } finally { signal?.removeEventListener('abort', abort) }
  }
  private finish(status: VoiceCallStatus) {
    const entry = this.active
    if (!entry) return
    clearTimeout(this.timer)
    clearTimeout(this.reconnectTimer)
    this.reconnectTimer = undefined
    this.active = undefined
    entry.call.status = status
    entry.opening = ''
    entry.resolve(receipt(entry.call))
    this.notify()
  }

  // Only a live, authenticated UI connection may claim an invitation.
  control(client: string, id: string, action: string) {
    if (!this.clients.has(client)) reject('client-offline')
    if (action === 'busy' || action === 'idle') {
      if (action === 'idle') this.busy.delete(client)
      else {
        this.busy.add(client)
        if (this.active?.call.status === 'ringing') this.finish('cancelled')
      }
      return { ok: true }
    }
    this.update()
    const entry = this.active
    if (!entry || id !== entry.call.callId) reject('call-expired')
    if (entry.call.status === 'ringing') {
      if (Date.now() >= entry.call.expiresAt) { this.finish('missed'); reject('call-expired') }
      if (action === 'decline') this.finish('declined')
      else if (action === 'accept' && !this.busy.size) return this.connect(client, entry)
      else reject('invalid-action', 400)
    } else {
      if (entry.owner !== client) reject('already-answered')
      if (action === 'connected' && entry.call.status === 'connecting') {
        clearTimeout(this.timer)
        entry.call.status = 'connected'
        entry.resolve(receipt(entry.call))
      } else if (action === 'end') this.finish(entry.call.status === 'connected' ? 'ended' : 'failed')
      else reject('invalid-action', 400)
    }
    return receipt(entry.call)
  }
}
