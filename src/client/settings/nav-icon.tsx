import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type { ReactElement } from 'react'
import { RiVoiceAiFill } from '../core-icons.js'
export const VOICE_READING_SECTION_ID = 'voice-reading'
export interface VoiceReadingNavIconProps { size: number }
export function VoiceReadingNavIcon({ size }: VoiceReadingNavIconProps): ReactElement { return <RiVoiceAiFill size={size} aria-hidden="true" focusable="false" /> }
export function registerVoiceReadingNavIcon(ctx: Context): () => void { return ctx.slots.register({ name: 'settings.section.icon', id: VOICE_READING_SECTION_ID }, VoiceReadingNavIcon) }
