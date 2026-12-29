import type { FileHandle } from 'node:fs/promises'
import type { ServerResponse } from 'node:http'
import { WAVEFORM_BARS, readWavWaveform } from '../utils/audio-waveform.js'

export async function sendWavWaveform(file: FileHandle, res: ServerResponse, head: boolean): Promise<void> {
  const levels = head ? undefined : await readWavWaveform(file)
  res.setHeader('cache-control', 'no-store')
  res.setHeader('content-type', 'application/octet-stream')
  res.setHeader('content-length', WAVEFORM_BARS)
  res.end(levels)
}
