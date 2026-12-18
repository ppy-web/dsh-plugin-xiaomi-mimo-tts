import type { Context } from '@deepseek-ai/cordis'
import type { VoiceCalls } from './voice-call-service.js'
import { TtsProviderError } from './provider-error.js'

interface JobEvent {
  type: string
  cause?: string
  awaited?: boolean
  job?: { owner?: string; id: string; status: string; kind: string; exitCode?: number }
}
interface Jobs {
  events: { subscribe(filter: { owners: 'scope' }, listener: (event: JobEvent) => void): () => void }
}
interface Sessions {
  get(id: string): { header: { origin?: string } } | undefined
}
export function notifyJob(calls: VoiceCalls, event: JobEvent, isSubagentSession?: (owner: string) => boolean) {
  const { job } = event
  if (!calls.enabled('job') || event.type !== 'settled' || event.cause !== 'producer' || !job?.owner) return
  if (job.status !== 'completed' && job.status !== 'failed') return
  // 子任务（subagent 会话）的后台任务不算本会话的任务，不能来电。
  if (isSubagentSession?.(job.owner)) return
  // 已被等待方（如 job_output wait）取走的结算不再重复来电。
  if (event.awaited) return
  const failed = job.status === 'failed' || !!job.exitCode
  // A producer's label may contain the entire shell command, including credentials.
  const kind = job.kind === 'bash' ? '后台命令' : '后台任务'
  const reason = kind + (failed ? '执行失败' : '已完成')
  try {
    calls.invite({ sessionId: job.owner, reason, requestId: job.id }, 'job')
  } catch (error) {
    if (!(error instanceof TtsProviderError)) throw error
  }
}

export function registerJobCalls(ctx: Context, calls: VoiceCalls) {
  ctx.inject(['jobs', 'sessions'] as never, child => {
    const { jobs, sessions } = child as unknown as { jobs: Jobs; sessions: Sessions }
    jobs.events.subscribe({ owners: 'scope' }, event => notifyJob(calls, event, owner => sessions.get(owner)?.header.origin === 'subagent'))
  })
}
