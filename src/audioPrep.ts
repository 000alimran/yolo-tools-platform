/**
 * Turn any audio/video file into small speech-ready MP3 chunks in the browser:
 * decode → 16 kHz mono → cut every ~10 minutes at the quietest nearby moment → 32 kbps MP3 (≈2.4 MB per chunk).
 */

export type AudioChunk = { blob: Blob; start: number; end: number }

const RATE = 16000
const KBPS = 32

function quietestCut(pcm: Float32Array, target: number, window = 8 * RATE, frame = Math.round(0.25 * RATE)) {
  const from = Math.max(frame, target - window), to = Math.min(pcm.length - frame, target + window)
  let best = target, bestEnergy = Infinity
  for (let i = from; i < to; i += frame / 2) {
    let e = 0
    for (let j = i; j < i + frame; j += 4) e += pcm[j] * pcm[j]
    if (e < bestEnergy) {
      bestEnergy = e
      best = i + frame / 2
    }
  }
  return Math.round(best)
}

function encode(worker: Worker, pcm: Float32Array, onProgress: (p: number) => void) {
  return new Promise<Blob>((resolve, reject) => {
    worker.onmessage = (ev) => {
      const m = ev.data
      if (m.type === 'progress') onProgress(m.value)
      else if (m.type === 'done') resolve(m.blob)
      else if (m.type === 'error') reject(new Error(m.message))
    }
    worker.onerror = () => reject(new Error('The audio encoder stopped unexpectedly.'))
    const copy = new Float32Array(pcm)
    worker.postMessage({ channels: [copy], sampleRate: RATE, kbps: KBPS }, [copy.buffer])
  })
}

export async function prepareChunks(file: File, onProgress: (label: string, p: number) => void, chunkSeconds = 600): Promise<{ chunks: AudioChunk[]; duration: number }> {
  onProgress('Reading the recording', 0)
  const bytes = await file.arrayBuffer()
  let audio: AudioBuffer
  try {
    audio = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(bytes)
  } catch {
    throw new Error("This browser couldn't read the file. Try an MP3, M4A or WAV version, or Chrome on a computer.")
  }

  // Mix down to mono
  let pcm = audio.getChannelData(0)
  if (audio.numberOfChannels > 1) {
    const mix = new Float32Array(pcm.length)
    for (let c = 0; c < audio.numberOfChannels; c++) {
      const ch = audio.getChannelData(c)
      for (let i = 0; i < ch.length; i++) mix[i] += ch[i] / audio.numberOfChannels
    }
    pcm = mix
  }

  const cuts = [0]
  for (let t = chunkSeconds * RATE; t < pcm.length - 60 * RATE; t += chunkSeconds * RATE) cuts.push(quietestCut(pcm, t))
  cuts.push(pcm.length)

  const worker = new Worker(new URL('./mp3Worker.ts', import.meta.url), { type: 'module' })
  const chunks: AudioChunk[] = []
  try {
    for (let i = 0; i < cuts.length - 1; i++) {
      const part = pcm.subarray(cuts[i], cuts[i + 1])
      const blob = await encode(worker, part, (p) => onProgress('Compressing audio', (i + p) / (cuts.length - 1)))
      chunks.push({ blob, start: cuts[i] / RATE, end: cuts[i + 1] / RATE })
    }
  } finally {
    worker.terminate()
  }
  return { chunks, duration: pcm.length / RATE }
}
