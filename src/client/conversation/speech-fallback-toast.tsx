import { useEffect } from 'react'
import type { Translate } from '../localization.js'
import type { LocalSpeechController } from '../playback/local-speech-controller.js'
import { useWarningToast } from '../use-warning-toast.js'

export function SpeechFallbackToast({ local, t }: { local: LocalSpeechController; t: Translate }) {
  const [warn, toast] = useWarningToast()
  useEffect(() => local.subscribeFallback((reason, engine) => {
    const message = t(engine === 'moss' ? 'fallback.moss' : 'fallback.browser')
    warn(message.replace('{reason}', t(`fallback.reason.${reason}`)))
  }), [local, t, warn])
  return toast
}
