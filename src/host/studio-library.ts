import { randomUUID } from 'node:crypto'
import { BREEZE_TTS_MODELS, doubaoVoiceField, doubaoVoiceMatchesModel, DOUBAO_TTS_MODELS, FISH_TTS_MODELS, STUDIO_DEFAULT_PAUSE_MS, STUDIO_MAX_LINE_CHARACTERS, STUDIO_MAX_LINES_PER_SCRIPT, STUDIO_MAX_SCRIPT_TITLE_LENGTH, STUDIO_MAX_ROLES, STUDIO_MAX_SCRIPTS, TTS_PROVIDERS, TTS_VOICES, normalizeStudioPauseMs, normalizeVoiceRate, pickStudioRoleColor, resolveTtsSettings, ttsSelection } from '../shared.js'
import type { ResolvedTtsSettings, StudioLine, StudioLineInput, StudioRole, StudioRoleInput, StudioRoleProvider, StudioScript, StudioScriptInput, TtsProvider } from '../shared.js'
import { materializeStudioScript } from '../text/studio-script-parser.js'
import type { SpeechSynthesisService } from '../host-api.js'
import { TtsProviderError } from './provider-error.js'
import type { StudioDirectorRecord, StudioRecords } from './studio-store.js'
import { SAFE_ID_PATTERN, type StudioState } from './studio-state.js'

export interface StudioImportScriptInput { id?: string; title: string; description?: string; text: string; defaultNarratorName?: string }
const SAFE_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/u
function cleanId(id?: string): string {
  if (id !== undefined) {
    if (typeof id !== 'string') throw new TtsProviderError('invalid-studio-id', 'Invalid Studio identifier.', 400)
    const trimmed = id.trim()
    if (!SAFE_ID_PATTERN.test(trimmed)) throw new TtsProviderError('invalid-studio-id', 'Invalid Studio identifier.', 400)
    return trimmed
  }
  return randomUUID()
}
function validateRoleProvider(provider: unknown): StudioRoleProvider {
  if (typeof provider !== 'string') throw new TtsProviderError('invalid-provider', 'Select a supported Studio voice provider.', 400)
  if (provider === 'moss' || TTS_PROVIDERS.includes(provider as TtsProvider) || /^external:[a-z0-9][a-z0-9._-]{0,119}$/u.test(provider)) { return provider as StudioRoleProvider }
  throw new TtsProviderError('invalid-provider', 'Browser system voices cannot run in background Studio tasks.', 400)
}

export class StudioLibrary {
  constructor(
    private readonly state: StudioState,
    private readonly speech: SpeechSynthesisService,
    private readonly currentSettings: () => ResolvedTtsSettings,
  ) {}

  private writableDirectorScript(requestId: string | undefined, id?: string): StudioDirectorRecord | undefined {
    const request = this.state.activeDirectorRequest(requestId)
    const scriptId = typeof id === 'string' ? id.trim() : undefined
    if (!request || !scriptId) return request
    const belongsToAnotherRequest = !request.scriptIds.includes(scriptId) && this.state.scripts.some(script => script.id === scriptId)
    if (belongsToAnotherRequest || request.recordings.some(recording => recording.scriptId === scriptId)) { throw new TtsProviderError('studio-director-script-conflict', undefined, 409) }
    return request
  }
  private directorScriptChange(request: StudioDirectorRecord | undefined, scriptId: string): Partial<StudioRecords> {
    if (!request || request.scriptIds.includes(scriptId)) return {}
    return this.state.directorRequestChange({ ...request, scriptIds: [...request.scriptIds, scriptId] })
  }
  private defaultRoleTemplate(name: string, color: string): StudioRole {
    const settings = resolveTtsSettings(this.currentSettings())
    const engine = this.speech.engineState()
    const now = Date.now()
    if (engine.provider.startsWith('external:')) {
      return {
        id: randomUUID(), name, color, provider: engine.provider, ...(engine.configurationId ? { configurationId: engine.configurationId } : {}),
        model: engine.selection?.model ?? engine.models?.[0]?.id ?? '', voice: engine.selection?.voice ?? engine.models?.[0]?.voices[0]?.id ?? '',
        ...(engine.selection?.speechInstruction ? { speechInstruction: engine.selection.speechInstruction } : {}), voiceRate: 1, createdAt: now, updatedAt: now,
      }
    }
    const selection = ttsSelection(settings)
    return {
      id: randomUUID(), name, color, provider: selection.provider, model: selection.model, voice: selection.voice,
      ...('voiceDesignPrompt' in selection && selection.voiceDesignPrompt ? { voiceDesignPrompt: selection.voiceDesignPrompt } : {}),
      ...('speechInstruction' in selection && selection.speechInstruction ? { speechInstruction: selection.speechInstruction } : {}), voiceRate: normalizeVoiceRate(settings.voiceRate),
      createdAt: now, updatedAt: now,
    }
  }
  private normalizeRoleInput(input: StudioRoleInput, existing?: StudioRole): StudioRole {
    if (!input || typeof input !== 'object') throw new TtsProviderError('invalid-request', 'Expected a role object.', 400)
    const name = typeof input.name === 'string' ? input.name.trim() : ''
    if (!name || Array.from(name).length > 32) throw new TtsProviderError('invalid-role-name', 'Role name must be 1..32 characters.', 400)
    const provider = validateRoleProvider(input.provider)
    const settings = resolveTtsSettings(this.currentSettings())
    const now = Date.now()
    const id = existing?.id ?? cleanId(input.id)
    const color = typeof input.color === 'string' && SAFE_COLOR_PATTERN.test(input.color.trim()) ? input.color.trim() : existing?.color ?? pickStudioRoleColor(this.state.roles.length)
    const voiceRate = input.voiceRate !== undefined ? normalizeVoiceRate(input.voiceRate) : existing?.voiceRate ?? 1
    const previous = existing?.provider === provider ? existing : undefined
    const speechInstruction = typeof input.speechInstruction === 'string' ? input.speechInstruction.trim().slice(0, 300) : previous?.speechInstruction
    let model = typeof input.model === 'string' ? input.model.trim() : previous?.model ?? ''
    const selectVoice = (fallback: string): string => typeof input.voice === 'string' ? input.voice.trim() : previous?.model === model ? previous.voice : fallback
    let voice: string
    let voiceDesignPrompt: string | undefined
    let configurationId: string | undefined
    if (provider === 'xiaomi') {
      if (!model) model = settings.model
      if (model !== 'mimo-v2.5-tts' && model !== 'mimo-v2.5-tts-voicedesign') throw new TtsProviderError('invalid-model', 'Invalid Xiaomi model.', 400)
      voice = selectVoice(settings.voice)
      if (model === 'mimo-v2.5-tts-voicedesign') {
        voiceDesignPrompt = (typeof input.voiceDesignPrompt === 'string' ? input.voiceDesignPrompt.trim().slice(0, 500) : previous?.voiceDesignPrompt ?? settings.voiceDesignPrompt.trim())
        if (!voiceDesignPrompt) throw new TtsProviderError('voice-required', 'Enter a Xiaomi voice design prompt.', 400)
      } else if (!TTS_VOICES.some(candidate => candidate === voice)) { throw new TtsProviderError('voice-unavailable', 'Select a Xiaomi preset voice.', 400) }
    } else if (provider === 'doubao') {
      if (!model) model = settings.doubaoModel
      if (!DOUBAO_TTS_MODELS.includes(model as typeof DOUBAO_TTS_MODELS[number])) throw new TtsProviderError('invalid-model', 'Invalid Doubao model.', 400)
      voice = selectVoice(settings[doubaoVoiceField(model as typeof DOUBAO_TTS_MODELS[number])])
      if (!doubaoVoiceMatchesModel(model, voice)) throw new TtsProviderError('voice-unavailable', 'Select a voice for this Doubao model.', 400)
      if (!voice) throw new TtsProviderError('voice-required', 'Select or enter a Doubao voice ID.', 400)
    } else if (provider === 'fish') {
      if (!model) model = settings.fishModel
      if (!FISH_TTS_MODELS.includes(model as typeof FISH_TTS_MODELS[number])) throw new TtsProviderError('invalid-model', 'Invalid Fish Audio model.', 400)
      voice = selectVoice(settings.fishVoice)
    } else if (provider === 'breeze') {
      if (!model) model = settings.breezeModel
      if (!BREEZE_TTS_MODELS.includes(model as typeof BREEZE_TTS_MODELS[number])) throw new TtsProviderError('invalid-model', 'Invalid Breeze model.', 400)
      voice = selectVoice(settings.breezeVoice)
      if (!voice) throw new TtsProviderError('voice-required', 'Select a Breeze voice.', 400)
    } else if (provider === 'moss') {
      model = 'moss-tts-nano'
      voice = selectVoice(settings.mossVoice)
      if (!voice) throw new TtsProviderError('moss-voice-required', 'Select a MOSS voice.', 400)
    } else {
      const state = this.speech.engineState()
      const engine = state.external ?? (state.provider.startsWith('external:') ? state : undefined)
      const selection = engine?.provider === provider ? engine.selection : undefined
      configurationId = input.configurationId?.trim() || previous?.configurationId || (engine?.provider === provider ? engine.configurationId : undefined)
      if (configurationId && configurationId.length > 200) throw new TtsProviderError('invalid-request', undefined, 400)
      if (!model) model = selection?.model ?? ''
      voice = selectVoice(selection?.model === model ? selection.voice : '')
    }
    return {
      id, name, color, provider, ...(configurationId ? { configurationId } : {}), model, voice, ...(voiceDesignPrompt ? { voiceDesignPrompt } : {}),
      ...(speechInstruction ? { speechInstruction } : {}), voiceRate, ...(existing?.enabled !== undefined ? { enabled: existing.enabled } : {}), createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    }
  }
  async saveRole(input: StudioRoleInput): Promise<StudioRole> {
    return this.state.mutate(async () => {
      const id = cleanId(input?.id)
      const existing = this.state.roles.find(role => role.id === id)
      if (!existing && this.state.roles.length >= STUDIO_MAX_ROLES) { throw new TtsProviderError('studio-role-limit-exceeded', 'Maximum number of Studio roles reached.', 409) }
      const role = this.normalizeRoleInput({ ...input, id }, existing)
      await this.state.commit({ roles: existing ? this.state.roles.map(item => item.id === id ? role : item) : [...this.state.roles, role] })
      return structuredClone(role)
    })
  }
  async setRoleEnabled(roleId: string, enabled: boolean): Promise<StudioRole> {
    return this.state.mutate(async () => {
      const id = cleanId(roleId)
      const existing = this.state.roles.find(role => role.id === id)
      if (!existing) throw new TtsProviderError('studio-role-not-found', 'Studio role not found.', 404)
      if ((existing.enabled !== false) === enabled) return structuredClone(existing)
      const role = { ...existing, enabled, updatedAt: Date.now() }
      await this.state.commit({ roles: this.state.roles.map(item => item.id === id ? role : item) })
      return structuredClone(role)
    })
  }
  async deleteRole(roleId: string): Promise<void> {
    await this.state.mutate(async () => {
      const roles = this.state.roles.filter(role => role.id !== roleId)
      if (roles.length === this.state.roles.length) throw new TtsProviderError('studio-role-not-found', 'Studio role not found.', 404)
      if (this.state.scripts.some(script => script.lines.some(line => line.roleId === roleId))) {
        throw new TtsProviderError('studio-role-in-use', 'Reassign its script lines before deleting this role.', 409)
      }
      await this.state.commit({ roles })
    })
  }
  normalizeLines(inputs: readonly StudioLineInput[], roles = this.state.roles): StudioLine[] {
    if (!Array.isArray(inputs) || inputs.length === 0) { throw new TtsProviderError('studio-lines-required', 'Add at least one script line.', 400) }
    if (inputs.length > STUDIO_MAX_LINES_PER_SCRIPT) { throw new TtsProviderError('studio-line-limit-exceeded', `A script may contain at most ${STUDIO_MAX_LINES_PER_SCRIPT} lines.`, 413) }
    const roleIds = new Set(roles.map(role => role.id))
    return inputs.map(item => {
      if (!item || typeof item !== 'object') throw new TtsProviderError('invalid-request', 'Invalid script line.', 400)
      const roleId = typeof item.roleId === 'string' ? item.roleId.trim() : ''
      if (!roleId || !roleIds.has(roleId)) throw new TtsProviderError('studio-role-not-found', 'Line references an unknown Studio role.', 400)
      const text = typeof item.text === 'string' ? item.text.trim() : ''
      if (!text) throw new TtsProviderError('text-required', 'Line text cannot be empty.', 400)
      if (Array.from(text).length > STUDIO_MAX_LINE_CHARACTERS) {
        throw new TtsProviderError('text-too-long', `Each Studio line may contain at most ${STUDIO_MAX_LINE_CHARACTERS} characters.`, 413)
      }
      const speechInstruction = typeof item.speechInstruction === 'string' && item.speechInstruction.trim() ? item.speechInstruction.trim().slice(0, 300) : undefined
      return { id: cleanId(item.id), roleId, text, ...(speechInstruction ? { speechInstruction } : {}), pauseAfterMs: normalizeStudioPauseMs(item.pauseAfterMs, STUDIO_DEFAULT_PAUSE_MS) }
    })
  }
  private prepareScript(input: StudioScriptInput, roles = this.state.roles): { script: StudioScript; scripts: StudioScript[] } {
    const title = typeof input?.title === 'string' ? input.title.trim().slice(0, STUDIO_MAX_SCRIPT_TITLE_LENGTH) : ''
    if (!title) throw new TtsProviderError('studio-title-required', 'Enter a script title.', 400)
    const id = cleanId(input.id)
    const existing = this.state.scripts.find(script => script.id === id)
    if (!existing && this.state.scripts.length >= STUDIO_MAX_SCRIPTS) { throw new TtsProviderError('studio-script-limit-exceeded', 'Maximum number of Studio scripts reached.', 409) }
    const lines = this.normalizeLines(input.lines, roles)
    const now = Date.now()
    const description = typeof input.description === 'string' && input.description.trim() ? input.description.trim().slice(0, 240) : undefined
    const script: StudioScript = { id, title, ...(description ? { description } : {}), lines, createdAt: existing?.createdAt ?? now, updatedAt: now }
    return { script, scripts: existing ? this.state.scripts.map(item => item.id === id ? script : item) : [script, ...this.state.scripts] }
  }
  async saveScript(input: StudioScriptInput, directorRequestId?: string): Promise<StudioScript> {
    return this.state.mutate(async () => {
      const request = this.writableDirectorScript(directorRequestId, input?.id)
      const { script, scripts } = this.prepareScript(input)
      await this.state.commit({ scripts, ...this.directorScriptChange(request, script.id) })
      return structuredClone(script)
    })
  }
  async importScript(input: StudioImportScriptInput, directorRequestId?: string): Promise<{ script: StudioScript; createdRoles: StudioRole[] }> {
    return this.state.mutate(async () => {
      const request = this.writableDirectorScript(directorRequestId, input.id)
      const rawText = typeof input.text === 'string' ? input.text : ''
      const { lines, createdRoles } = materializeStudioScript(
        rawText,
        this.state.roles,
        (name, color) => this.defaultRoleTemplate(name, color),
        () => randomUUID(),
        input.defaultNarratorName || '旁白',
      )
      const roles = [...this.state.roles, ...createdRoles]
      if (roles.length > STUDIO_MAX_ROLES) { throw new TtsProviderError('studio-role-limit-exceeded', 'Maximum number of Studio roles reached.', 409) }
      const { script, scripts } = this.prepareScript({ ...(input.id ? { id: input.id } : {}), title: input.title, ...(input.description ? { description: input.description } : {}), lines }, roles)
      await this.state.commit({ roles, scripts, ...this.directorScriptChange(request, script.id) })
      return structuredClone({ script, createdRoles })
    })
  }
  async deleteScript(scriptId: string): Promise<void> {
    await this.state.mutate(async () => {
      const scripts = this.state.scripts.filter(script => script.id !== scriptId)
      if (scripts.length === this.state.scripts.length) throw new TtsProviderError('studio-script-not-found', 'Studio script not found.', 404)
      await this.state.commit({ scripts })
    })
  }
}
