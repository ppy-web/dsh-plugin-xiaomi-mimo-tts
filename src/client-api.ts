import type {} from '@deepseek-ai/cordis'
export interface XiaomiMimoTtsService { play(text: string): void; stop(): void; getPcmPlaybackSource?(): AudioNode | null }
declare module '@deepseek-ai/cordis' {
  interface Context { xiaomiMimoTts: XiaomiMimoTtsService }
}
