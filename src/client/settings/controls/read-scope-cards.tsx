import type { ReactElement } from 'react'
import { useId } from 'react'
import { Tag, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { TTS_READ_SCOPES } from '../../shared.js'
import type { TtsReadScope } from '../../shared.js'
import type { Translate } from '../../localization.js'
import { readScopeHintKey, readScopeLabelKey } from '../voice-reading-options.js'
const SAMPLE_PARAGRAPH_LINES = [2, 3, 2] as const
const PREVIEW_PARAGRAPHS: Record<TtsReadScope, readonly number[]> = { smart: [0], full: [0, 1, 2], concise: [0, 2] }
interface ReadScopeCardsProps { value: TtsReadScope; disabled: boolean; t: Translate; hintDisplay?: 'inline' | 'tooltip'; onChange: (value: TtsReadScope) => void }
export function ReadScopeCards({ value, disabled, t, hintDisplay = 'inline', onChange }: ReadScopeCardsProps): ReactElement {
  const id = useId()
  return <div className="xmimo-read-scope">
    <fieldset className="xmimo-read-scope-fieldset" disabled={disabled}>
      <legend className="xmimo-read-scope-sr-only">{t('settings.readScope')}</legend>
      <div className="xmimo-read-scope-options">
        {TTS_READ_SCOPES.map(scope => {
          const paragraphs = PREVIEW_PARAGRAPHS[scope]
          const hint = t(readScopeHintKey(scope))
          const option = <label className="xmimo-read-scope-option" key={scope} data-xmimo-select-option="true">
            {/* A label forwards clicks to its input; avoid toggling the tooltip twice. */}
            <input type="radio" name={id} value={scope} checked={scope === value} disabled={disabled} aria-labelledby={`${id}-${scope}-title`}
              aria-describedby={hintDisplay === 'tooltip' ? `${id}-${scope}-hint` : scope === value ? `${id}-hint` : undefined}
              onClick={hintDisplay === 'tooltip' ? event => { event.stopPropagation() } : undefined} onChange={() => { onChange(scope) }} />
            <span className="xmimo-read-scope-card">
              <span className="xmimo-read-scope-heading">
                <span id={`${id}-${scope}-title`}>{t(readScopeLabelKey(scope))}</span>
                {scope === 'concise' ? <Tag tone="info" className="xmimo-tts-experimental-tag">{t('settings.experimental')}</Tag> : null}
                <span className="xmimo-read-scope-radio" aria-hidden="true" />
              </span>
              <span className="xmimo-read-scope-sample" aria-hidden="true">
                {SAMPLE_PARAGRAPH_LINES.map((lineCount, index) => <span key={index} className="xmimo-read-scope-paragraph" data-spoken={paragraphs.includes(index)}>
                  {Array.from({ length: lineCount }, (_, line) => <span key={line} className="xmimo-read-scope-skeleton-line" />)}
                </span>)}
              </span>
            </span>
            {hintDisplay === 'tooltip' ? <span className="xmimo-read-scope-sr-only" id={`${id}-${scope}-hint`}>{hint}</span> : null}
          </label>
          return hintDisplay === 'tooltip' ? <Tooltip key={scope} label={hint} side="top" maxWidth={300} openOnClick portal>{option}</Tooltip> : option
        })}
      </div>
    </fieldset>
    {hintDisplay === 'inline' ? <p className="xmimo-read-scope-hint" id={`${id}-hint`} aria-live="polite">{t(readScopeHintKey(value))}</p> : null}
  </div>
}
