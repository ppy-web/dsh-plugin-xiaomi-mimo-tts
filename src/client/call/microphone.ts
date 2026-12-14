// Keep capture on the audio thread even when the conversation is rendering a long answer.
const PROCESSOR = `
class CallInput extends AudioWorkletProcessor {
  frame = new Int16Array(320)
  offset = 0
  process(inputs) {
    const data = inputs[0][0]
    if (data) for (const sample of data) {
      this.frame[this.offset++] = Math.max(-32768, Math.min(32767, sample * 32768))
      if (this.offset === this.frame.length) {
        this.port.postMessage(this.frame, [this.frame.buffer])
        this.frame = new Int16Array(320)
        this.offset = 0
      }
    }
    return true
  }
}
registerProcessor('xmimo-call', CallInput)
`

export interface Microphone {
  mute(muted: boolean): void
  select(deviceId: string): Promise<void>
  deviceId(): string
}

export async function captureMicrophone(signal: AbortSignal, frame: (pcm: Int16Array) => void, failed: () => void): Promise<Microphone> {
  signal.throwIfAborted()
  const context = new AudioContext({ sampleRate: 16000 })
  let current: { stream: MediaStream; node: AudioWorkletNode; track: MediaStreamTrack } | undefined
  let muted = false
  function release() {
    const previous = current
    current = undefined
    previous?.node.port.close()
    previous?.node.disconnect()
    previous?.stream.getTracks().forEach(track => track.stop())
  }
  const close = () => {
    release()
    if (context.state !== 'closed') void context.close()
  }
  signal.addEventListener('abort', close, { once: true })
  async function select(deviceId: string) {
    signal.throwIfAborted()
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true,
        ...(deviceId ? { deviceId: { exact: deviceId } } : {}) },
    })
    let node: AudioWorkletNode | undefined
    try {
      signal.throwIfAborted()
      const [track] = stream.getAudioTracks()
      track.enabled = !muted
      const onFailure = () => { if (current?.stream === stream) failed() }
      track.addEventListener('ended', onFailure, { once: true, signal })
      node = new AudioWorkletNode(context, 'xmimo-call', { channelCountMode: 'explicit', channelCount: 1, numberOfOutputs: 0 })
      node.onprocessorerror = onFailure
      node.port.onmessage = event => { if (current?.stream === stream && track.enabled && !signal.aborted) frame(event.data) }
      context.createMediaStreamSource(stream).connect(node)
      // Swap only once the new device is working. A rejected permission keeps the old mic usable.
      release()
      current = { stream, node, track }
    } catch (error) {
      node?.port.close()
      node?.disconnect()
      stream.getTracks().forEach(track => track.stop())
      throw error
    }
  }
  try {
    await context.resume()
    signal.throwIfAborted()
    const url = URL.createObjectURL(new Blob([PROCESSOR], { type: 'text/javascript' }))
    try { await context.audioWorklet.addModule(url) } finally { URL.revokeObjectURL(url) }
    await select('')
    return {
      select,
      deviceId: () => current?.track.getSettings().deviceId ?? '',
      mute(value) { muted = value; if (current) current.track.enabled = !muted },
    }
  } catch (error) {
    signal.removeEventListener('abort', close)
    if (!signal.aborted) close()
    throw error
  }
}
