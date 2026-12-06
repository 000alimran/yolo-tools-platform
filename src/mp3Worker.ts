/// <reference lib="webworker" />
import { Mp3Encoder } from '@breezystack/lamejs'

type Job = { channels: Float32Array[]; sampleRate: number; kbps: number }

const BLOCK = 1152

function toInt16(input: Float32Array) {
  const out = new Int16Array(input.length)
  for (let i = 0; i < input.length; i++) {
    const s = Math.max(-1, Math.min(1, input[i]))
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff
  }
  return out
}

self.onmessage = (event: MessageEvent<Job>) => {
  try {
    const { channels, sampleRate, kbps } = event.data
    const stereo = channels.length > 1
    const left = toInt16(channels[0])
    const right = stereo ? toInt16(channels[1]) : undefined
    const encoder = new Mp3Encoder(stereo ? 2 : 1, sampleRate, kbps)
    const parts: Uint8Array[] = []
    const total = left.length
    let lastReport = 0

    for (let i = 0; i < total; i += BLOCK) {
      const l = left.subarray(i, i + BLOCK)
      const chunk = right ? encoder.encodeBuffer(l, right.subarray(i, i + BLOCK)) : encoder.encodeBuffer(l)
      if (chunk.length) parts.push(new Uint8Array(chunk))
      if (i - lastReport > sampleRate * 5) {
        lastReport = i
        self.postMessage({ type: 'progress', value: i / total })
      }
    }
    const end = encoder.flush()
    if (end.length) parts.push(new Uint8Array(end))

    const blob = new Blob(parts as BlobPart[], { type: 'audio/mpeg' })
    self.postMessage({ type: 'done', blob })
  } catch (err) {
    self.postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) })
  }
}
