import { memo, useId } from 'react'
import type { ReactElement } from 'react'
import { READ_ALOUD_WAVE_STYLES } from '../../shared.js'
import type { ReadAloudWaveStyle } from '../../shared.js'
import type { LocaleKey, Translate } from '../../localization.js'
import { AnimatedAudioLines } from '../../conversation/animated-audio-lines.js'
import { useReducedMotion } from '../../conversation/voiceorbs/lib/use-reduced-motion.js'

const LABELS: Record<ReadAloudWaveStyle, LocaleKey> = {
  default: 'settings.readAloudWaveDefault', stagger: 'settings.readAloudWaveStagger',
  dots: 'settings.readAloudWaveDots', wave: 'settings.readAloudWaveFlow',
}

export const ReadAloudWaveCards = memo(function ReadAloudWaveCards({ value, disabled, rainbow, t, onChange }: {
  value: ReadAloudWaveStyle; disabled: boolean; rainbow: boolean; t: Translate; onChange: (style: ReadAloudWaveStyle) => void
}): ReactElement {
  const name = useId(); const reducedMotion = useReducedMotion()
  return <fieldset className="xmimo-read-scope-fieldset xmimo-read-scope xmimo-read-aloud-wave" disabled={disabled}>
    <legend className="xmimo-read-scope-sr-only">{t('settings.readAloudWaveEffects')}</legend>
    {reducedMotion ? <p className="xmimo-read-aloud-wave-note">{t('settings.readAloudWaveReducedMotion')}</p> : null}
    <div className="xmimo-read-scope-options xmimo-read-aloud-wave-options">
      {READ_ALOUD_WAVE_STYLES.map(style => {
        const selected = value === style
        return <label className="xmimo-read-scope-option" key={style}>
          <input type="radio" name={name} value={style} checked={selected} onChange={() => onChange(style)} />
          <span className="xmimo-read-scope-card">
            <span className="xmimo-read-scope-heading">{t(LABELS[style])}<span className="xmimo-read-scope-radio" aria-hidden="true" /></span>
            <span className="xmimo-read-aloud-wave-sample"><AnimatedAudioLines size={30} variant={style} rainbow={rainbow} animated={selected} /></span>
          </span>
        </label>
      })}
    </div>
  </fieldset>
})
