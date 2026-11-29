function hasValidImageMagicBytes(mimeSubtype: string, base64Payload: string): boolean {
  try {
    const sample = base64Payload.slice(0, 64);
    const alignedLen = sample.length >= 16 ? sample.length - (sample.length % 4) : sample.length;
    const rawBin = atob(sample.slice(0, alignedLen));
    const bytes = new Uint8Array(rawBin.length);
    for (let i = 0; i < rawBin.length; i += 1) {
      bytes[i] = rawBin.charCodeAt(i);
    }
    const type = mimeSubtype.toLowerCase();
    if (type === 'png') {
      return (
        bytes.length >= 8 &&
        bytes[0] === 0x89 &&
        bytes[1] === 0x50 &&
        bytes[2] === 0x4e &&
        bytes[3] === 0x47 &&
        bytes[4] === 0x0d &&
        bytes[5] === 0x0a &&
        bytes[6] === 0x1a &&
        bytes[7] === 0x0a
      );
    }
    if (type === 'jpeg' || type === 'jpg') {
      return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    }
    if (type === 'webp') {
      return (
        bytes.length >= 12 &&
        rawBin.slice(0, 4) === 'RIFF' &&
        rawBin.slice(8, 12) === 'WEBP'
      );
    }
    return false;
  } catch {
    return false;
  }
}

function isPrivateOrLocalHostname(rawHost: string): boolean {
  const host = String(rawHost || '').trim().replace(/^\[|\]$/g, '').toLowerCase();
  if (!host) return true;
  if (
    host === 'localhost' ||
    host === '::1' ||
    host === '0.0.0.0' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost')
  ) {
    return true;
  }
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4Match) {
    const [, a, b] = ipv4Match.map(Number);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  return false;
}

export function sanitizeImageSrc(raw?: string | null): string | null {
  if (!raw) return null;
  const val = String(raw).trim();
  if (!val) return null;
  const dataMatch = /^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/i.exec(val);
  if (dataMatch) {
    return hasValidImageMagicBytes(dataMatch[1], dataMatch[2]) ? val : null;
  }
  if (val.startsWith('/assets/') && !val.includes('..') && !val.includes('\\')) {
    return val;
  }
  try {
    const parsed = new URL(val);
    if (
      parsed.protocol === 'https:' &&
      !parsed.username &&
      !parsed.password &&
      !isPrivateOrLocalHostname(parsed.hostname)
    ) {
      return val;
    }
  } catch {
    // invalid URL
  }
  return null;
}

const YOUTUBE_ALLOWED_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtu.be',
  'studio.youtube.com',
]);

export function sanitizeYouTubeUrl(raw?: string | null): string | null {
  if (!raw) return null;
  const val = String(raw).trim();
  if (!val) return null;
  try {
    const parsed = new URL(val);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
    if (!YOUTUBE_ALLOWED_HOSTS.has(parsed.hostname.toLowerCase())) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function sanitizeHttpsUrl(raw?: string | null): string | null {
  if (!raw) return null;
  const val = String(raw).trim();
  if (!val) return null;
  try {
    const parsed = new URL(val);
    if (
      parsed.protocol === 'https:' &&
      !parsed.username &&
      !parsed.password &&
      !isPrivateOrLocalHostname(parsed.hostname)
    ) {
      return parsed.toString();
    }
  } catch {
    // invalid URL
  }
  return null;
}

export function sanitizeSafeHref(raw?: string | null, fallback = '#turnamen'): string {
  const val = String(raw || '').trim();
  if (!val) return fallback;
  if (/^#[A-Za-z0-9_-]+$/.test(val)) {
    return val;
  }
  if (val.startsWith('/') && !val.startsWith('//') && !val.includes('\\')) {
    return val;
  }
  try {
    const parsed = new URL(val);
    if (
      (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
      !parsed.username &&
      !parsed.password
    ) {
      return parsed.toString();
    }
  } catch {
    // invalid URL
  }
  return fallback;
}

export function maskAccountNumber(accountNumber?: string | null): string {
  const clean = String(accountNumber || '').trim();
  if (!clean) return '****';
  if (clean.length <= 4) return '*'.repeat(Math.max(4, clean.length));
  return `${'*'.repeat(Math.min(10, clean.length - 4))}${clean.slice(-4)}`;
}
