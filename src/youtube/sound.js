// Reads what a YouTube song sounds like right now, for the visualizer. It listens to a
// copy of the audio, so nothing here can silence or delay the music. Never for Spotify:
// its Developer Policy (III.13) does not allow analyzing its content.
const LOWEST = 50; // Hz
const HIGHEST = 14000;

export function createSound(audio) {
  let copy = null;
  let context = null;
  let analyser = null;
  let node = null;
  let track = null;
  let bins = null;
  let samples = null;

  // Whether there is something to read. The track changes when the stream is built again.
  function connect() {
    if (!audio.captureStream || typeof AudioContext !== 'function') return false;
    copy ??= audio.captureStream();
    const [now] = copy.getAudioTracks();
    if (!now) return false;
    if (!context) {
      context = new AudioContext();
      analyser = context.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.7;
      analyser.minDecibels = -80;
      analyser.maxDecibels = -20;
      bins = new Uint8Array(analyser.frequencyBinCount);
      samples = new Float32Array(analyser.fftSize);
    }
    if (now !== track) {
      node?.disconnect();
      node = context.createMediaStreamSource(new MediaStream([now]));
      node.connect(analyser); // and to nothing else: this copy is never heard
      track = now;
    }
    if (context.state === 'suspended') context.resume();
    return context.state === 'running';
  }

  return {
    // The strength of each of `count` bands, bass first, from 0 to 1. Null if it can't be read.
    bands(count) {
      if (!connect()) return null;
      analyser.getByteFrequencyData(bins);
      const width = context.sampleRate / analyser.fftSize;
      const edge = (i) => Math.round(LOWEST * (HIGHEST / LOWEST) ** (i / count) / width);
      return Array.from({ length: count }, (_, i) => {
        const from = Math.max(edge(i), 1);
        return Math.max(...bins.subarray(from, Math.max(edge(i + 1), from + 1))) / 255;
      });
    },

    // The shape of the sound, from -1 to 1. Null if it can't be read.
    wave() {
      if (!connect()) return null;
      analyser.getFloatTimeDomainData(samples);
      return samples;
    },

    rest() {
      if (context?.state === 'running') context.suspend();
    },
  };
}
