// A fake MediaSource, audio element and helper, on Vitest's fake timers.
// A fake song file is a real sidx box followed by 10 s "frag" boxes that say which time they hold.
import { vi } from 'vitest';
import { PIECE } from '../src/youtube/feeder.js';

const RATE = 16_000; // bytes per second of music
const FRAG = 10;

export function songFile(seconds) {
  const n = Math.ceil(seconds / FRAG);
  const header = 32 + n * 12;
  const frags = [];
  let total = header;
  for (let i = 0; i < n; i++) {
    const duration = Math.min(FRAG, seconds - i * FRAG);
    const size = Math.round(duration * RATE);
    frags.push({ byte: total, size, time: i * FRAG, duration });
    total += size;
  }
  const bytes = (from, length) => {
    const out = new Uint8Array(Math.max(0, Math.min(length, total - from)));
    const put = (at, data) => data.forEach((value, k) => {
      const i = at + k - from;
      if (i >= 0 && i < out.length) out[i] = value;
    });
    const head = new DataView(new ArrayBuffer(header));
    head.setUint32(0, header);
    head.setUint32(4, 0x73696478);
    head.setUint32(16, 1000);
    head.setUint16(30, n);
    frags.forEach((f, i) => {
      head.setUint32(32 + i * 12, f.size);
      head.setUint32(36 + i * 12, f.duration * 1000);
    });
    put(0, new Uint8Array(head.buffer));
    for (const f of frags) {
      if (f.byte + 16 <= from || f.byte >= from + out.length) continue;
      const box = new DataView(new ArrayBuffer(16));
      box.setUint32(0, f.size);
      box.setUint32(4, 0x66726167);
      box.setFloat32(8, f.time);
      box.setFloat32(12, f.duration);
      put(f.byte, new Uint8Array(box.buffer));
    }
    return out.buffer;
  };
  return { total, bytes, frags };
}

const timeRanges = (list) => ({ length: list.length, start: (i) => list[i][0], end: (i) => list[i][1] });

class FakeSourceBuffer extends EventTarget {
  constructor(source) {
    super();
    this.source = source;
    this.ranges = [];
    this.updating = false;
    this.timestampOffset = 0;
    this.head = [];
    this.box = null;
  }

  get buffered() { return timeRanges(this.ranges); }

  begin(work) {
    if (this.updating) throw new Error('InvalidStateError: updating');
    this.source.readyState = 'open';
    this.updating = true;
    setTimeout(() => {
      work();
      this.updating = false;
      this.dispatchEvent(new Event('updateend'));
    }, 1);
  }

  abort() {
    if (this.source.readyState !== 'open') throw new Error('InvalidStateError: not open');
    this.head = [];
    this.box = null;
  }

  appendBuffer(data) {
    if (this.quota && this.quota-- > 0) throw Object.assign(new Error('full'), { name: 'QuotaExceededError' });
    this.begin(() => this.parse(new Uint8Array(data)));
  }

  parse(data) {
    let at = 0;
    while (at < data.length) {
      if (!this.box) {
        while (this.head.length < 16 && at < data.length) this.head.push(data[at++]);
        if (this.head.length < 16) return;
        const view = new DataView(new Uint8Array(this.head).buffer);
        const size = view.getUint32(0);
        const type = view.getUint32(4);
        if (type !== 0x73696478 && type !== 0x66726167) throw new Error('parser lost its place');
        this.box = {
          left: size - 16, size, got: 16, audio: type === 0x66726167, time: view.getFloat32(8), duration: view.getFloat32(12),
        };
        this.head = [];
      }
      const take = Math.min(this.box.left, data.length - at);
      at += take;
      this.box.left -= take;
      this.box.got += take;
      if (this.box.audio) {
        const from = this.timestampOffset + this.box.time;
        this.add(from, from + (this.box.duration * this.box.got) / this.box.size);
      }
      if (!this.box.left) this.box = null;
    }
  }

  add(start, end) {
    const all = [...this.ranges, [start, end]].sort((a, b) => a[0] - b[0]);
    this.ranges = [];
    for (const [a, b] of all) {
      const last = this.ranges.at(-1);
      if (last && a <= last[1] + 0.01) last[1] = Math.max(last[1], b);
      else this.ranges.push([a, b]);
    }
    this.source.length = Math.max(this.source.length || 0, end);
  }

  remove(from, to) {
    if (!(from >= 0 && from < this.source.length && to > from)) throw new Error(`TypeError: remove(${from}, ${to})`);
    this.removed ??= [];
    this.removed.push([from, to]);
    this.begin(() => {
      this.ranges = this.ranges.flatMap(([a, b]) => [[a, Math.min(b, from)], [Math.max(a, to), b]].filter(([x, y]) => y > x));
    });
  }
}

export class FakeMediaSource extends EventTarget {
  static all = [];

  constructor() {
    super();
    this.readyState = 'closed';
    this.length = NaN;
    this.sb = null;
    FakeMediaSource.all.push(this);
  }

  addSourceBuffer() { return (this.sb = new FakeSourceBuffer(this)); }

  get duration() { return this.length; }

  set duration(value) {
    if (this.readyState !== 'open' || this.sb.updating) throw new Error('InvalidStateError: duration');
    if (value < (this.sb.ranges.at(-1)?.[1] ?? 0)) throw new Error('InvalidStateError: below the buffer');
    this.length = value;
  }

  endOfStream() {
    if (this.readyState !== 'open' || this.sb.updating) throw new Error('InvalidStateError: endOfStream');
    this.readyState = 'ended';
    this.length = this.sb.ranges.at(-1)?.[1] ?? 0;
  }
}

export class FakeAudio extends EventTarget {
  constructor() {
    super();
    this.paused = true;
    this.ended = false;
    this.error = null;
    this.volume = 1;
    this.playbackRate = 1;
    this.speed = 1; // lets a test get through a long song quickly
    this.time = 0;
    this.source = null;
    this.ticks = 0;
    setInterval(() => this.tick(), 100);
  }

  set src(url) {
    const source = FakeMediaSource.all[Number(url.split(':')[1])];
    this.source = source;
    this.time = 0;
    this.paused = true;
    this.ended = false;
    this.error = null;
    setTimeout(() => {
      source.readyState = 'open';
      source.dispatchEvent(new Event('sourceopen'));
    }, 1);
  }

  range(t = this.time) { return this.source?.sb?.ranges.find(([a, b]) => t >= a - 0.1 && t < b - 0.001); }

  get seeking() { return !this.ended && this.sought === true && !this.range(); }

  get currentTime() { return this.time; }

  set currentTime(value) {
    const length = this.source?.length;
    this.time = length >= 0 ? Math.min(value, length) : value;
    this.sought = true;
    this.ended = false;
  }

  play() {
    if (this.ended) this.currentTime = 0;
    if (this.paused) {
      this.paused = false;
      this.dispatchEvent(new Event('play'));
    }
    return this.blocked ? Promise.reject(Object.assign(new Error('blocked'), { name: 'NotAllowedError' })) : Promise.resolve();
  }

  pause() {
    if (this.paused) return;
    this.paused = true;
    this.dispatchEvent(new Event('pause'));
  }

  tick() {
    if (this.paused || this.error) return;
    const range = this.range();
    if (range) {
      this.time = Math.min(range[1], Math.max(this.time, range[0]) + 0.1 * this.speed);
      this.sought = false;
      if (++this.ticks % 3 === 0) this.dispatchEvent(new Event('timeupdate'));
    } else if (this.source.readyState === 'ended' && this.time >= this.source.length - 0.01) {
      this.ended = true;
      this.paused = true;
      this.dispatchEvent(new Event('pause'));
      this.dispatchEvent(new Event('ended'));
    }
  }

  fail() {
    this.error = { message: 'decode' };
    this.dispatchEvent(new Event('error'));
  }
}

export function fakeHelper(lengths) {
  const files = new Map(Object.entries(lengths).map(([id, seconds]) => [id, songFile(seconds)]));
  const api = {
    down: false,
    broken: new Set(), // songs YouTube does not deliver
    brokenAfter: new Map(), // id -> byte from which pieces fail
    delays: {}, // id -> ms before prepare answers
    events: [],
    calls: [],
    file: (id) => files.get(id),
    log: (event, data) => api.events.push({ event, ...data }),
    of: (event) => api.events.filter((e) => e.event === event),
    prepare: vi.fn((id, signal) => answer(`prepare ${id}`, id, signal, api.delays[id] ?? 50, () => ({ seconds: lengths[id] }))),
    piece: vi.fn((id, from, signal) => answer(`piece ${id} ${from}`, id, signal, 20, () => {
      if (from >= (api.brokenAfter.get(id) ?? Infinity)) throw new Error('refused');
      return { data: files.get(id).bytes(from, PIECE), total: files.get(id).total };
    })),
  };
  function answer(call, id, signal, ms, work) {
    api.calls.push(call);
    return new Promise((resolve, reject) => {
      signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      setTimeout(() => {
        if (api.down) return reject(Object.assign(new Error('unreachable'), { down: true }));
        if (api.broken.has(id)) return reject(new Error('refused'));
        try { resolve(work()); } catch (error) { reject(error); }
      }, ms);
    });
  }
  return api;
}

export function setUp() {
  vi.useFakeTimers();
  FakeMediaSource.all = [];
  URL.createObjectURL = (source) => `blob:${FakeMediaSource.all.indexOf(source)}`;
}

export const run = (seconds) => vi.advanceTimersByTimeAsync(seconds * 1000);

export const track = (id, seconds = 0) => ({
  uri: `youtube:${id}`, id, title: id.toUpperCase(), artist: 'x', durationMs: seconds * 1000, imageUrl: null, url: id,
});
