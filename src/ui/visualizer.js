// Makes the bars follow the music, or draws its wave in their place; it is a button
// that changes between the two. When the sound can't be read, the bars go on as an ornament.
const FRAME_MS = 33;
// Most music stays well under full scale, and its wave would look flat.
const WAVE_GAIN = 2;

// The line last drawn on each set of bars, for whoever stands on it.
const lines = new WeakMap();

// How far down from the top of the bars the wave is, `x` pixels from their left.
export function waveAt(el, x) {
  const line = lines.get(el);
  return line?.length ? line[Math.max(0, Math.min(Math.round(x), line.length - 1))] : el.clientHeight / 2;
}

export function visualize(el, sound, { wave = false, onChange = () => {} } = {}) {
  const spans = [...el.querySelectorAll('span')];
  const still = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
  let canvas = null;
  let playing = false;
  let request = null;
  let last = 0;

  function drawBars() {
    const levels = sound.bands(spans.length);
    if (levels) spans.forEach((span, i) => { span.style.transform = `scaleY(${Math.max(levels[i], 0.04).toFixed(3)})`; });
    return Boolean(levels);
  }

  function drawWave() {
    const samples = sound.wave();
    if (!samples) return false;
    if (!canvas) {
      canvas = document.createElement('canvas');
      el.append(canvas);
    }
    const scale = globalThis.devicePixelRatio || 1;
    const [width, height] = [el.clientWidth, el.clientHeight];
    if (canvas.width !== Math.round(width * scale)) canvas.width = Math.round(width * scale);
    if (canvas.height !== Math.round(height * scale)) canvas.height = Math.round(height * scale);
    const pen = canvas.getContext('2d');
    pen.setTransform(scale, 0, 0, scale, 0, 0);
    pen.clearRect(0, 0, width, height);
    pen.strokeStyle = getComputedStyle(el).color;
    pen.lineWidth = 1.5;
    // Starts where the wave rises through zero, so that it does not jump about.
    const shown = samples.length / 2;
    let from = 0;
    while (from < shown && !(samples[from] <= 0 && samples[from + 1] > 0)) from++;
    if (from === shown) from = 0;
    const line = [];
    pen.beginPath();
    for (let x = 0; x <= width; x++) {
      const value = WAVE_GAIN * samples[from + Math.floor((x / width) * (shown - 1))];
      line[x] = height / 2 - Math.max(-1, Math.min(value, 1)) * (height / 2 - 1);
      pen.lineTo(x, line[x]);
    }
    pen.stroke();
    lines.set(el, line);
    return true;
  }

  function frame(now) {
    request = requestAnimationFrame(frame);
    if (now - last < FRAME_MS) return;
    last = now;
    const live = !still?.matches && (wave ? drawWave() : drawBars());
    el.classList.toggle('live', live);
    el.classList.toggle('wave', live && wave);
  }

  // Not while hidden either: then only the music goes on.
  function update() {
    const run = playing && !document.hidden;
    if (run && request === null) request = requestAnimationFrame(frame);
    if (!run) {
      if (request !== null) cancelAnimationFrame(request);
      request = null;
      sound.rest();
    }
  }

  document.addEventListener('visibilitychange', update);
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'view';
  button.append(el);
  // With less motion there is nothing to change.
  button.disabled = Boolean(still?.matches);
  const label = () => {
    button.title = wave ? 'Show the bars' : 'Show the wave';
    button.setAttribute('aria-label', button.title);
  };
  button.addEventListener('click', () => {
    wave = !wave;
    label();
    onChange(wave);
  });
  label();

  return {
    button,
    setPlaying(now) {
      if (now === playing) return;
      playing = now;
      update();
    },
  };
}
