import type { PassportConnectionStatus, PassportPreset } from '../../types/passport.js'
import type { Translate } from '../localization.js'
import type { VoiceReadingSelectOption } from './voice-reading-select.js'

export function passportPresetOptions(current: string, presets: readonly PassportPreset[] | undefined, t: Translate): VoiceReadingSelectOption[] {
  const options: VoiceReadingSelectOption[] = [{ id: '', label: t('passport.hostDefault') }]
  if (current && !presets?.some(item => item.id === current)) {
    options.push({ id: current, label: `${current} — ${t('passport.presetUnavailable')}`, disabled: true })
  }
  for (const { id, name, unavailable } of presets ?? []) {
    if (id === '') continue
    const label = name ? `${name} · ${id}` : id
    options.push({ id, label: unavailable ? `${label} — ${t('passport.presetUnavailable')}` : label, disabled: !!unavailable })
  }
  return options
}

export function passportAsrOptions(current: string, choices: PassportConnectionStatus['recognitionChoices'], t: Translate): VoiceReadingSelectOption[] {
  const options: VoiceReadingSelectOption[] = [{ id: 'host', label: t('passport.asr.host') }]
  if (current !== 'host' && !choices?.some(choice => choice.id === current)) {
    options.push({ id: current, label: `${current} · ${t('passport.asrNotReady')}`, disabled: true })
  }
  for (const { id, name, configured } of choices ?? []) {
    if (id === 'host') continue
    options.push({ id, label: `${name} · ${t(configured ? 'passport.asrReady' : 'passport.asrNotReady')}`, disabled: !configured })
  }
  return options
}
