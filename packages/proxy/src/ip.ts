// Per-IP limiter key (review 13, S2-3). Cookies are free to mint, so the per-IP limit is the only
// per-client brake; an IPv6 client owns a whole /64, so keying on the full address would let it rotate
// addresses past the limit. IPv4 is keyed in full, IPv6 on its first 64 bits.
const V4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const HEXTET = /^[0-9a-f]{1,4}$/;

function v4(s: string): string | null {
  const m = V4.exec(s);
  return m && m.slice(1).every((o) => Number(o) <= 255) ? s : null;
}

// Eight 4-digit hextets, or null if the text is not a valid IPv6 address.
function expandV6(input: string): string[] | null {
  let s = input.split('%')[0] ?? ''; // drop a zone id
  const tail = /(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(s);
  if (tail) {
    const t = v4(tail[1] ?? '');
    if (!t) return null;
    const [a, b, c, d] = t.split('.').map(Number) as [number, number, number, number];
    s = `${s.slice(0, tail.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const rest = halves[1] ? halves[1].split(':') : [];
  let groups: string[];
  if (halves.length === 1) {
    groups = head;
  } else {
    const fill = 8 - head.length - rest.length;
    if (fill < 1) return null; // `::` stands for at least one group
    groups = [...head, ...Array<string>(fill).fill('0'), ...rest];
  }
  if (groups.length !== 8 || !groups.every((g) => HEXTET.test(g))) return null;
  return groups.map((g) => g.padStart(4, '0'));
}

// Anything that is not a valid address maps to one shared "unknown" key rather than a fresh bucket.
export function ipKey(raw: string | null): string {
  const ip = (raw ?? '').trim().toLowerCase();
  const plain = v4(ip);
  if (plain) return plain;
  const mapped = /^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(ip);
  if (mapped) return v4(mapped[1] ?? '') ?? 'unknown';
  const groups = ip.includes(':') ? expandV6(ip) : null;
  return groups ? `v6:${groups.slice(0, 4).join(':')}` : 'unknown';
}
