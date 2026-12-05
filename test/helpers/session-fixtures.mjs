import { buildSessionHeader, checkSessionLog, SessionLogOffset } from '@deepseek-ai/dsh-session'
import { ArraySessionData } from '@deepseek-ai/dsh-session-data'
import { Session } from '@deepseek-ai/dsh-session-store'

// DSH 0.2.3-alpha.4 removed the static Session.create / SessionStore.create constructors.
// A Session is now built from writable Session data; these helpers keep the tests on the
// public construction path without needing a persistence provider.

/** Detached Session over fresh in-memory data, not entered into any store. */
export function createDetachedSession(id, meta) {
  const header = buildSessionHeader(id, meta)
  const data = new ArraySessionData(checkSessionLog(header.id, header, [], SessionLogOffset(0), 'snapshot'))
  return Session.fromData(data, { mode: 'create' })
}

/** New Session published onto ctx.sessions, using the store's registered message projections. */
export function createLiveSession(ctx, id, meta) {
  const header = buildSessionHeader(id, meta)
  const data = new ArraySessionData(checkSessionLog(header.id, header, [], SessionLogOffset(0), 'snapshot'))
  const session = ctx.sessions.prepare(data, { mode: 'create' })
  ctx.effect(() => ctx.sessions.enter(session))
  ctx.sessions.announce(session)
  return session
}
