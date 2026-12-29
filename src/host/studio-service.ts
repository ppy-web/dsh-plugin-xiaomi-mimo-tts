import type { StudioProgress } from '../types/studio.js'
import { randomUUID } from 'node:crypto'
import { stat } from 'node:fs/promises'
import { STUDIO_MAX_TASKS, TTS_VOICES, prepareTtsText, resolveTtsSettings } from '../shared.js'
import type { ResolvedTtsSettings, StudioLine, StudioLineInput, StudioRole, StudioRoleInput, StudioScript, StudioScriptInput, StudioSnapshot, StudioTask, StudioTaskLine } from '../shared.js'
import type { SpeechSynthesisService, StudioDirectorReceipt } from '../host-api.js'
import { synthesizeMoss } from './moss.js'
import { TtsProviderError } from './provider-error.js'
import { StudioDiskStore } from './studio-store.js'
import { stitchWavSegments } from './wav-stitcher.js'
import { StudioLibrary, type StudioImportScriptInput } from './studio-library.js'
import { StudioTaskScheduler, studioPlaybackRate } from './studio-task-scheduler.js'
import { StudioState } from './studio-state.js'

export type { StudioImportScriptInput } from './studio-library.js'
export interface StudioStartTaskInput { scriptId?: string; title?: string; lines?: StudioLineInput[]; autoStart?: boolean }

function studioTaskLine(line: StudioLine, role: StudioRole): StudioTaskLine {
  if (role.enabled === false) throw new TtsProviderError('studio-role-disabled', `Enable or replace the Studio role “${role.name}”.`, 409)
  const instruction = line.speechInstruction?.trim() || role.speechInstruction?.trim()
  return {
    lineId: line.id, roleId: role.id, roleName: role.name, roleColor: role.color, provider: role.provider, ...(role.configurationId ? { configurationId: role.configurationId } : {}),
    model: role.model, voice: role.voice, ...(role.voiceDesignPrompt ? { voiceDesignPrompt: role.voiceDesignPrompt } : {}), ...(instruction ? { speechInstruction: instruction } : {}),
    voiceRate: role.voiceRate, text: line.text, pauseAfterMs: line.pauseAfterMs, status: 'pending',
  }
}

export class HostSpeechStudioService {
  private readonly state: StudioState
  private readonly library: StudioLibrary
  private readonly scheduler: StudioTaskScheduler
  private disposal: Promise<void> | undefined

  constructor(
    private readonly speech: SpeechSynthesisService,
    private readonly currentSettings: () => ResolvedTtsSettings,
    store = new StudioDiskStore(),
    private readonly synthesizeMossAudio: typeof synthesizeMoss = synthesizeMoss,
    warn: (message: string) => void = () => {},
  ) {
    this.state = new StudioState(store, warn)
    this.library = new StudioLibrary(this.state, speech, currentSettings)
    this.scheduler = new StudioTaskScheduler(
      this.state,
      (line, signal) => this.synthesizeLineWav(line, signal),
      line => this.validateExternalLine(line),
    )
  }

  subscribe = (listener: () => void): (() => void) => this.state.subscribe(listener)

  ensureLoaded(): Promise<void> {
    return this.state.ensureLoaded()
  }

  eventSnapshot(instanceId: string, revision: number): Promise<StudioSnapshot | StudioProgress> {
    return this.state.eventSnapshot(instanceId, revision)
  }

  snapshot(): Promise<StudioSnapshot> {
    return this.state.snapshot()
  }

  getDirectorRequest(requestId: string): Promise<StudioDirectorReceipt> {
    return this.state.getDirectorRequest(requestId)
  }

  beginDirectorRequest(requestId: string, fingerprint: string, canStart: boolean): Promise<boolean> {
    return this.state.beginDirectorRequest(requestId, fingerprint, canStart)
  }

  finishDirectorRequest(requestId: string, outcome: 'completed' | 'failed' | 'interrupted'): Promise<void> {
    return this.state.finishDirectorRequest(requestId, outcome)
  }

  saveRole(input: StudioRoleInput): Promise<StudioRole> {
    return this.library.saveRole(input)
  }

  setRoleEnabled(roleId: string, enabled: boolean): Promise<StudioRole> {
    return this.library.setRoleEnabled(roleId, enabled)
  }

  deleteRole(roleId: string): Promise<void> {
    return this.library.deleteRole(roleId)
  }

  saveScript(input: StudioScriptInput, directorRequestId?: string): Promise<StudioScript> {
    return this.library.saveScript(input, directorRequestId)
  }

  importScript(input: StudioImportScriptInput, directorRequestId?: string): Promise<{ script: StudioScript; createdRoles: StudioRole[] }> {
    return this.library.importScript(input, directorRequestId)
  }

  deleteScript(scriptId: string): Promise<void> {
    return this.library.deleteScript(scriptId)
  }

  async startTask(input: StudioStartTaskInput, directorRequestId?: string): Promise<StudioTask> {
    const task = await this.state.mutate(async () => {
      const request = this.state.activeDirectorRequest(directorRequestId)
      if (request) {
        if (!input.scriptId || !request.scriptIds.includes(input.scriptId)) { throw new TtsProviderError('studio-director-script-conflict', undefined, 409) }
        const existing = request.recordings.find(recording => recording.scriptId === input.scriptId)
        if (existing) return structuredClone(this.state.findTask(existing.taskId))
      }
      if (this.state.tasks.length >= STUDIO_MAX_TASKS) { throw new TtsProviderError('studio-task-limit-exceeded', 'Delete old Studio tasks before starting new ones.', 409) }
      const script = input.scriptId ? this.state.scripts.find(item => item.id === input.scriptId) : undefined
      if (input.scriptId && !script) throw new TtsProviderError('studio-script-not-found', 'Studio script not found.', 404)
      if (!script && !input.lines) throw new TtsProviderError('invalid-request', 'Provide a scriptId or lines to start a Studio task.', 400)
      const lines = script?.lines ?? this.library.normalizeLines(input.lines!)
      if (!lines.length) throw new TtsProviderError('studio-lines-required', 'Add at least one script line.', 400)
      const title = (typeof input.title === 'string' ? input.title.trim().slice(0, 80) : '') || script?.title || '未命名剧集'
      const roles = new Map(this.state.roles.map(role => [role.id, role]))
      const taskLines = lines.map(line => {
        const role = roles.get(line.roleId)
        if (!role) throw new TtsProviderError('studio-role-not-found', 'Assign every line to an existing Studio role before recording.', 400)
        return studioTaskLine(line, role)
      })
      const now = Date.now()
      const task: StudioTask = {
        id: randomUUID(), ...(script ? { scriptId: script.id } : {}), title, status: input.autoStart === false ? 'paused' : 'queued', createdAt: now, updatedAt: now,
        totalLines: taskLines.length, completedLines: 0, failedLines: 0, lines: taskLines,
      }
      await this.state.commit({
        tasks: [task, ...this.state.tasks], ...(request && script ? this.state.directorRequestChange({ ...request, recordings: [...request.recordings, { scriptId: script.id, taskId: task.id }] }) : {}),
      })
      return structuredClone(task)
    })
    if (task.status === 'queued') this.scheduler.kickWorker()
    return task
  }

  private async stopTask(taskId: string, mode: 'pause' | 'cancel'): Promise<StudioTask> {
    const result = await this.state.mutate(async () => {
      const task = this.state.findTask(taskId)
      const active = this.scheduler.active
      if (active?.taskId === taskId) {
        if (task.status === 'running' || task.status === 'queued') this.scheduler.stopRun(active, mode)
        return active
      }
      const canStop = task.status === 'queued' || (mode === 'cancel' && (task.status === 'paused' || task.status === 'failed'))
      if (!canStop) return structuredClone(task)
      const stopped: StudioTask = { ...task, status: mode === 'pause' ? 'paused' : 'canceled', updatedAt: Date.now() }
      await this.state.commitTask(stopped)
      if (mode === 'cancel') await this.state.cleanFiles(() => this.state.store.deleteTaskFiles(taskId))
      return stopped
    })
    if ('finished' in result) {
      await result.finished
      return structuredClone(this.state.findTask(taskId))
    }
    return result
  }
  async pauseTask(taskId: string): Promise<StudioTask> { return this.stopTask(taskId, 'pause') }
  async cancelTask(taskId: string): Promise<StudioTask> { return this.stopTask(taskId, 'cancel') }
  private resetForResume(task: StudioTask): void {
    for (const line of task.lines) { if (line.status === 'failed' || line.status === 'running') {
      line.status = 'pending'
      delete line.errorCode
    } }
    delete task.errorCode
    task.completedLines = task.lines.filter(line => line.status === 'completed').length
    task.failedLines = 0
    task.status = 'queued'
    task.updatedAt = Date.now()
  }
  async resumeTask(taskId: string): Promise<StudioTask> {
    const result = await this.state.mutate(async () => {
      const task = structuredClone(this.state.findTask(taskId))
      if (task.status !== 'paused' && task.status !== 'failed') return task
      this.resetForResume(task)
      await this.state.commitTask(task)
      return task
    })
    if (result.status === 'queued') this.scheduler.kickWorker()
    return result
  }
  async retryTaskLine(taskId: string, lineIndex: number): Promise<StudioTask> {
    const result = await this.state.mutate(async () => {
      const task = structuredClone(this.state.findTask(taskId))
      if (!Number.isInteger(lineIndex) || lineIndex < 0 || lineIndex >= task.lines.length) { throw new TtsProviderError('invalid-request', 'Line index out of range.', 400) }
      if (this.scheduler.active?.taskId === taskId || !['paused', 'failed', 'queued'].includes(task.status)) {
        throw new TtsProviderError('studio-task-busy', 'Pause an unfinished task before retrying a line.', 409)
      }
      await this.state.store.clearLineCache(taskId, lineIndex)
      const target = task.lines[lineIndex]!
      target.status = 'pending'
      delete target.errorCode
      this.resetForResume(task)
      await this.state.updateStorage(task.id)
      await this.state.commitTask(task)
      return task
    })
    this.scheduler.kickWorker()
    return result
  }
  async deleteTask(taskId: string): Promise<void> {
    for (;;) {
      const active = await this.state.mutate(async () => {
        const task = this.state.findTask(taskId)
        if (this.scheduler.active?.taskId === taskId) {
          if (task.status === 'running' || task.status === 'queued') this.scheduler.stopRun(this.scheduler.active, 'cancel')
          return this.scheduler.active
        }
        await this.state.commit({ tasks: this.state.tasks.filter(item => item.id !== taskId) })
        await this.state.cleanFiles(() => this.state.store.deleteTaskFiles(taskId))
      })
      if (!active) return
      await active.finished
    }
  }
  async getTaskAudioFile(taskId: string): Promise<{ path: string; size: number; task: StudioTask }> {
    await this.state.ensureLoaded()
    const task = this.state.tasks.find(item => item.id === taskId)
    if (!task || task.status !== 'completed') { throw new TtsProviderError('studio-audio-unavailable', 'Completed Studio audio was not found.', 404) }
    const path = this.state.store.outputPath(taskId)
    const info = await stat(path).catch(() => null)
    if (!info || !info.isFile()) { throw new TtsProviderError('studio-audio-unavailable', 'Completed Studio audio file is missing on disk.', 404) }
    return { path, size: info.size, task: structuredClone(task) }
  }

  async previewLine(input: StudioLineInput, signal: AbortSignal): Promise<Buffer> {
    if (this.state.disposed) throw new TtsProviderError('speech-service-disposed', undefined, 503)
    await this.state.ensureLoaded()
    signal.throwIfAborted()
    const line = this.library.normalizeLines([input])[0]!
    const role = this.state.roles.find(item => item.id === line.roleId)!
    const selected = studioTaskLine(line, role)
    const wav = await this.synthesizeLineWav(selected, signal)
    signal.throwIfAborted()
    return stitchWavSegments([{ wav, pauseAfterMs: 0, speed: studioPlaybackRate(selected) }]).wav
  }
  private async synthesizeLineWav(line: StudioTaskLine, signal: AbortSignal): Promise<Buffer> {
    if (line.provider === 'moss') {
      const settings = resolveTtsSettings(this.currentSettings())
      if (!settings.mossEnabled) throw new TtsProviderError('moss-disabled', 'Enable MOSS local voice before recording MOSS roles.', 409)
      if (!line.voice.trim()) throw new TtsProviderError('moss-voice-required', 'Select a MOSS voice for this role.', 400)
      const spoken = prepareTtsText(line.text)
      if (!spoken) throw new TtsProviderError('text-required', 'Line text contains no speakable content.', 400)
      const timeoutSignal = AbortSignal.timeout(settings.requestTimeoutMs)
      const combined = AbortSignal.any([signal, timeoutSignal])
      return this.synthesizeMossAudio(settings.mossBaseURL, line.voice, spoken, combined, { maxAudioBytes: settings.maxWavAudioBytes })
    }
    const request = { text: line.text, provider: line.provider, format: 'wav' as const, signal, bypassCache: true }
    if (line.provider.startsWith('external:')) {
      const engine = this.validateExternalLine(line)
      const selection = line.model || line.voice || line.speechInstruction
      const model = engine.models?.find(item => item.id === line.model)
      const instruction = line.speechInstruction ?? ''
      const allowed = model?.speechInstruction && (!model.instructions || model.instructions.some(item => item.id === instruction))
      return (await this.speech.synthesize({
        ...request, ...(line.model ? { model: line.model } : {}), ...(line.voice ? { voice: line.voice } : {}), ...(selection ? { speechInstruction: allowed ? instruction : '' } : {}),
      })).data
    }
    if (!line.model || (line.provider !== 'fish' && line.model !== 'mimo-v2.5-tts-voicedesign' && !line.voice.trim())) {
      throw new TtsProviderError('voice-required', 'Select a model and voice for this role.', 400)
    }
    if (line.provider === 'xiaomi' && line.model === 'mimo-v2.5-tts-voicedesign' && !line.voiceDesignPrompt?.trim()) {
      throw new TtsProviderError('voice-required', 'Enter a Xiaomi voice design prompt.', 400)
    }
    if (line.provider === 'xiaomi' && line.model !== 'mimo-v2.5-tts-voicedesign' && !TTS_VOICES.some(voice => voice === line.voice)) {
      throw new TtsProviderError('voice-unavailable', 'Select a Xiaomi preset voice.', 400)
    }
    const audio = await this.speech.synthesize({
      ...request, model: line.model, voice: line.voice, ...(line.provider === 'xiaomi' && line.voiceDesignPrompt ? { voiceDesignPrompt: line.voiceDesignPrompt } : {}),
      speechInstruction: line.speechInstruction ?? '', voiceRate: line.voiceRate,
    })
    return audio.data
  }
  private validateExternalLine(line: StudioTaskLine) {
    const state = this.speech.engineState()
    const engine = state.external ?? (state.provider.startsWith('external:') ? state : undefined)
    if (!engine || engine.provider !== line.provider || !engine.ready || (engine.configurationId !== undefined && line.configurationId !== engine.configurationId)
      || (engine.models && !engine.models.some(model => model.id === line.model && model.voices.some(voice => voice.id === line.voice)))) {
      throw new TtsProviderError('external-provider-unavailable', undefined, 409)
    }
    return engine
  }

  dispose(): Promise<void> {
    if (this.disposal) return this.disposal
    this.state.disposed = true
    this.disposal = this.state.close(this.scheduler.stop())
    return this.disposal
  }
}
