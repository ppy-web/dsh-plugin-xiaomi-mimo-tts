import type { VoiceCallService } from './types/call-invitation.js'
export type { VoiceCallService, VoiceCallRequest, VoiceCallReceipt, VoiceCallStatus } from './types/call-invitation.js'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { TtsProvider } from './types/providers.js'
import type { StudioLine, StudioLineInput, StudioRole, StudioRoleInput, StudioRoleProvider, StudioScript, StudioScriptInput, StudioProgress, StudioSnapshot, StudioTask, StudioTaskLine, StudioTaskStatus } from './types/studio.js'
import type { VoiceAgeGroup, VoiceGender, VoiceLanguageCode } from './types/voice-catalog.js'
export type { StudioLine, StudioLineInput, StudioRole, StudioRoleInput, StudioRoleProvider, StudioScript, StudioScriptInput, StudioProgress, StudioSnapshot, StudioTask, StudioTaskLine, StudioTaskStatus }
export { TtsProviderError } from './host/provider-error.js'
export type SpeechProviderId = TtsProvider | `external:${string}`
export interface SpeechVoiceCapabilities {
  id: string
  name: string
  language?: VoiceLanguageCode
  gender?: VoiceGender
  ageGroup?: VoiceAgeGroup
}
export interface ExternalSpeechSelection { model: string; voice: string; speechInstruction?: string }
export type ExternalSpeechConfigurationChange = { selection: ExternalSpeechSelection; configurationId?: never } | { configurationId: string; selection?: never }
export interface ExternalSpeechModel {
  id: string; name: string; voices: SpeechVoiceCapabilities[]; streaming?: boolean; speechInstruction?: boolean; instructions?: { id: string; name: string }[]
  audioTags?: { value: string; name: string }[]
}
export interface ExternalSpeechProviderSnapshot {
  name: string; ready: boolean; unavailableReason?: string; formats: ('wav' | 'mp3')[]; maxTextLength: number; modelName?: string; voiceName?: string; models?: ExternalSpeechModel[]
  selection?: ExternalSpeechSelection; configurable?: boolean; managementPath?: string; managementBundle?: string; configurationId?: string; configurations?: { id: string; name: string }[]
  configurationSwitchable?: boolean
}
export interface ExternalSpeechProvider {
  apiVersion: 1; id: `external:${string}`; getSnapshot(): ExternalSpeechProviderSnapshot; subscribe(listener: () => void): () => void
  synthesize(request: { text: string; format: 'wav' | 'mp3'; signal: AbortSignal } & Partial<ExternalSpeechSelection>): Promise<{ data: Uint8Array; format: 'wav' | 'mp3' }>
  streamPcm?(request: { text: string; signal: AbortSignal } & Partial<ExternalSpeechSelection>): AsyncIterable<Uint8Array>
  configure?(selection: ExternalSpeechSelection, options: { signal: AbortSignal }): Promise<void>
  selectConfiguration?(configurationId: string, options: { signal: AbortSignal }): Promise<void>
}
export interface SpeechEngineState {
  provider: SpeechProviderId; revision: number; name: string; ready: boolean; unavailableReason?: string; formats: ('wav' | 'mp3')[]; maxTextLength: number; streaming: boolean
  modelName?: string; voiceName?: string; models?: ExternalSpeechModel[]; selection?: ExternalSpeechSelection; configurable?: boolean; managementPath?: string; managementBundle?: string
  configurationId?: string; configurations?: { id: string; name: string }[]; configurationSwitchable?: boolean; external?: ExternalSpeechEngineState
}
export interface ExternalSpeechEngineState extends Omit<SpeechEngineState, 'provider' | 'external'> { provider: `external:${string}` }
export interface RegisterExternalProviderOptions { activate?: boolean }
export type SpeechFormat = 'mp3' | 'wav' | 'silk'
export interface SpeechModelCapabilities {
  id: string; voices: SpeechVoiceCapabilities[]; customVoice: boolean; voiceDesign: boolean; speechInstruction: boolean; audioTags: boolean; voiceRate: boolean; streaming: boolean
  duplex: boolean
}
export interface SpeechProviderCapabilities {
  id: SpeechProviderId; configured: boolean; ready: boolean; unavailableReason?: string; selectedModel: string; selectedVoice: string; maxTextLength: number
  models: SpeechModelCapabilities[]
}
export interface SpeechCapabilities { engine?: SpeechEngineState; provider: SpeechProviderId; formats: SpeechFormat[]; providers: SpeechProviderCapabilities[] }
export interface SpeechDownload { audioId: string; url: string; expiresAt: string; size: number; format: SpeechFormat; contentType: string; durationMs?: number }
export interface SpeechSynthesisOptions {
  provider?: SpeechProviderId; engineRevision?: number; model?: string; voice?: string; voiceDesignPrompt?: string; speechInstruction?: string
  voiceRate?: number; format?: SpeechFormat
}
export interface PreparedSpeechSynthesis {
  provider: SpeechProviderId
  model?: string
  voice?: string
  format: SpeechFormat
  engineRevision: number
  /** Opaque configuration identity for comparisons within this synthesis service's lifetime. */
  configFingerprint: string
}
export interface SpeechRequest extends SpeechSynthesisOptions {
  text: string; bypassCache?: boolean; maxDurationMs?: number; splitLongText?: boolean; signal?: AbortSignal
  /** For complete synthesis. A mismatch rejects with speech-engine-changed before cache lookup or synthesis. */
  expectedConfigFingerprint?: string
}
export interface SpeechAudio { data: Buffer; text: string; provider: SpeechProviderId; format: SpeechFormat; contentType: string; durationMs?: number }
export interface SpeechArtifact { path: string; size: number; format: SpeechFormat; contentType: string; durationMs?: number; remove(): Promise<void> }
export interface SpeechDeliveryContext { agent: Agent; signal: AbortSignal; automatic?: boolean; validateRoute?(signal: AbortSignal): Promise<void> }
export interface SpeechDeliveryResult { adapter: string; path?: string; messageId?: string; target?: string }
export interface SpeechDeliveryAdapter {
  id: string; format: SpeechFormat; conversation?: SpeechConversationDelivery; check?(context: SpeechDeliveryContext): void | Promise<void>
  send(audio: SpeechAudio, context: SpeechDeliveryContext): Promise<SpeechDeliveryResult>
  sendStream?(source: AsyncIterable<Uint8Array>, context: SpeechDeliveryContext): Promise<SpeechDeliveryResult>
}
export interface SpeechConversationDelivery { supports(agent: Agent, signal: AbortSignal): boolean | Promise<boolean>; limits(): { maxAutoCharacters: number; maxDurationMs: number } }
export interface SpeechConversationCapability { format: SpeechFormat; automatic: boolean; policy: SpeechConversationDelivery }
export interface SpeechSynthesisService {
  registerProvider(provider: ExternalSpeechProvider, options?: RegisterExternalProviderOptions): () => void; readonly engineRevision: number; engineState(): SpeechEngineState
  subscribeEngine(listener: () => void): () => void
  configureProvider(request: { provider: SpeechProviderId; engineRevision: number; signal?: AbortSignal } & ExternalSpeechConfigurationChange): Promise<SpeechEngineState>
  resolveProvider(request: Pick<SpeechRequest, 'provider' | 'engineRevision'>): SpeechProviderId
  prepareSynthesis(options?: SpeechSynthesisOptions): PreparedSpeechSynthesis
  streamPcm(request: SpeechRequest, consume: (bytes: Uint8Array) => void | Promise<void>): Promise<void>; capabilities(): SpeechCapabilities; currentProvider?(): SpeechProviderId
  supportsAudioTags?(): boolean; synthesize(request: SpeechRequest): Promise<SpeechAudio>; exportAudio(request: SpeechRequest): Promise<SpeechArtifact>
  registerDelivery(adapter: SpeechDeliveryAdapter): () => void; hasDelivery(id: string): boolean; conversationDelivery?(id: string): SpeechConversationCapability | undefined
  setDeliveryEnabled(id: string, enabled: boolean): void; isAutomaticDeliveryEnabled(id: string): boolean; setAutomaticDeliveryEnabled(id: string, enabled: boolean): void
  deliver(request: SpeechRequest, adapter: string, context: SpeechDeliveryContext): Promise<SpeechDeliveryResult>
}
export interface StudioDirectorReceipt { requestId: string; status: 'generating' | 'submitted' | 'incomplete' | 'failed' | 'interrupted'; scriptIds: string[]; taskIds: string[] }
export interface SpeechStudioService {
  eventSnapshot(instanceId: string, revision: number): Promise<StudioProgress | StudioSnapshot>
  subscribe(listener: () => void): () => void; snapshot(): Promise<StudioSnapshot>; getDirectorRequest(requestId: string): Promise<StudioDirectorReceipt>
  saveRole(input: StudioRoleInput): Promise<StudioRole>; setRoleEnabled(roleId: string, enabled: boolean): Promise<StudioRole>; deleteRole(roleId: string): Promise<void>
  saveScript(input: StudioScriptInput): Promise<StudioScript>
  importScript(input: { id?: string; title: string; description?: string; text: string; defaultNarratorName?: string }): Promise<{ script: StudioScript; createdRoles: StudioRole[] }>
  deleteScript(scriptId: string): Promise<void>; startTask(input: { scriptId?: string; title?: string; lines?: StudioLineInput[]; autoStart?: boolean }): Promise<StudioTask>
  pauseTask(taskId: string): Promise<StudioTask>; resumeTask(taskId: string): Promise<StudioTask>; retryTaskLine(taskId: string, lineIndex: number): Promise<StudioTask>
  cancelTask(taskId: string): Promise<StudioTask>; deleteTask(taskId: string): Promise<void>; previewLine(input: StudioLineInput, signal: AbortSignal): Promise<Buffer>
  getTaskAudioFile(taskId: string): Promise<{ path: string; size: number; task: StudioTask }>
}
declare module '@deepseek-ai/cordis' {
  interface Context { voiceCall: VoiceCallService; speechSynthesis: SpeechSynthesisService; speechStudio: SpeechStudioService }
  interface Events {
    'speech/delivered'(payload: { agent: Agent; result: SpeechDeliveryResult; automatic: boolean }): void
    'speech/failed'(payload: { agent: Agent; adapter: string; code: string; automatic: boolean }): void
  }
}
