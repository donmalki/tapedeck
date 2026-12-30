// Reads the index (the sidx box) at the front of a fragmented MP4 file.

function findSidx(view) {
  for (let at = 0; at + 8 <= view.byteLength;) {
    const size = view.getUint32(at);
    if (view.getUint32(at + 4) === 0x73696478) return at + size <= view.byteLength ? { at, size } : null;
    if (size < 8) return null;
    at += size;
  }
  return null;
}

// Where the fragment holding this second starts: {byte, time}, or null without a usable index.
export function fragmentAt(data, seconds) {
  const view = new DataView(data);
  const box = findSidx(view);
  if (!box || box.size < 32) return null;
  const end = box.at + box.size;
  let at = box.at + 8;
  const long = view.getUint8(at) === 1;
  const timescale = view.getUint32(at + 8);
  at += 12;
  if (!timescale || at + (long ? 20 : 12) > end) return null;
  const read = () => {
    const value = long ? Number(view.getBigUint64(at)) : view.getUint32(at);
    at += long ? 8 : 4;
    return value;
  };
  let time = read() / timescale;
  let byte = end + read();
  const count = view.getUint16(at + 2);
  at += 4;
  if (!count || at + count * 12 > end) return null;
  for (let i = 0; i < count; i++, at += 12) {
    const size = view.getUint32(at);
    // The top bit points to another index instead of audio.
    if (size >= 0x80000000) return null;
    const duration = view.getUint32(at + 4) / timescale;
    if (seconds < time + duration || i === count - 1) break;
    time += duration;
    byte += size;
  }
  return { byte, time };
}
