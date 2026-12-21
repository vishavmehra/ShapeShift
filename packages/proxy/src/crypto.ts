// WebCrypto helpers: HMAC-SHA-256 and a salted short hash. Available in Workers and Node 20+.
// VERIFIED LOCALLY (wrangler 4.176.0, workerd, 2026-12-21): crypto.subtle HMAC sign/verify and SHA-256 digest in Pages Functions.
const enc = new TextEncoder();

export const b64u = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function unb64u(s: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) return null;
  try {
    const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

const key = (secret: string, usage: KeyUsage[]) =>
  crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, usage);

export async function hmac(secret: string, data: string): Promise<string> {
  const sig = await crypto.subtle.sign('HMAC', await key(secret, ['sign']), enc.encode(data));
  return b64u(new Uint8Array(sig));
}

// subtle.verify compares in constant time.
export async function hmacOk(secret: string, data: string, sig: string): Promise<boolean> {
  const raw = unb64u(sig);
  return raw !== null && crypto.subtle.verify('HMAC', await key(secret, ['verify']), raw, enc.encode(data));
}

// Constant-time string equality (D-141, the relay secret). Both sides are hashed to 32 bytes first, so the lengths never differ
// and the loop never stops early. Plain WebCrypto; the Workers-only crypto.subtle.timingSafeEqual is deliberately not used.
export async function safeEqual(a: string, b: string): Promise<boolean> {
  const dig = async (s: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)));
  const x = await dig(a);
  const y = await dig(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < x.length; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

// 64 bits of SHA-256(salt:value) as hex. This is the only form in which a visitor id or an IP
// reaches the limiter or a log line (docs/security.md §9H).
export async function hashId(salt: string, value: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', enc.encode(`${salt}:${value}`));
  return [...new Uint8Array(d).slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
