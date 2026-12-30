// The songs to play. Every entry is its own object, so a song can be there several times.
export function createQueue() {
  let entries = [];
  const listeners = new Set();
  const make = (track) => ({ track, failed: false });
  const changed = () => listeners.forEach((listener) => listener());

  // The first song that has not failed, going from an entry in one direction.
  function walk(from, step) {
    let i = entries.indexOf(from);
    if (i < 0) return null;
    for (i += step; i >= 0 && i < entries.length; i += step) if (!entries[i].failed) return entries[i];
    return null;
  }

  return {
    get entries() { return entries; },
    first: () => entries.find((entry) => !entry.failed) ?? null,
    // A song still playing from an earlier queue is followed by the start of this one.
    after(entry) { return entries.includes(entry) ? walk(entry, 1) : this.first(); },
    before: (entry) => walk(entry, -1),

    replace(tracks) {
      entries = tracks.map(make);
      changed();
      return entries;
    },

    add(track) {
      entries.push(make(track));
      changed();
    },

    // With no anchor in the queue, the song goes first.
    insertAfter(anchor, track) {
      entries.splice(entries.indexOf(anchor) + 1, 0, make(track));
      changed();
    },

    // For a song that started although another one was expected.
    moveAfter(entry, anchor) {
      if (!entries.includes(entry) || !entries.includes(anchor) || walk(anchor, 1) === entry) return;
      entries.splice(entries.indexOf(entry), 1);
      entries.splice(entries.indexOf(anchor) + 1, 0, entry);
      changed();
    },

    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
