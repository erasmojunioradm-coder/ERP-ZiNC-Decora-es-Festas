import net from 'node:net';

function stripIpv6Brackets(host: string): string {
  const lower = host.trim().toLowerCase();
  if (lower.startsWith('[') && lower.endsWith(']')) {
    return lower.slice(1, -1);
  }
  return lower;
}

export function isLoopbackIp(rawIp: string | undefined | null): boolean {
  if (!rawIp) return false;
  const ip = stripIpv6Brackets(rawIp);
  if (ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1') {
    return true;
  }
  if (net.isIP(ip) === 4) {
    return ip.startsWith('127.');
  }
  if (ip.startsWith('::ffff:')) {
    const mappedV4 = ip.slice('::ffff:'.length);
    return net.isIP(mappedV4) === 4 && mappedV4.startsWith('127.');
  }
  return false;
}

export function isPrivateOrLoopbackIp(rawHost: string): boolean {
  const host = stripIpv6Brackets(rawHost);
  const ipVersion = net.isIP(host);
  if (ipVersion === 4) {
    const parts = host.split('.').map((n) => Number(n));
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return false;
    }
    const [a, b] = parts as [number, number, number, number];
    if (a === 127) return true; // 127.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    return false;
  }
  if (ipVersion === 6) {
    return host === '::1' || host === '0:0:0:0:0:0:0:1';
  }
  return false;
}

function parseHostnameToken(entry: string): string | null {
  const trimmed = entry.trim();
  if (!trimmed) return null;
  try {
    const parsed = trimmed.includes('://')
      ? new URL(trimmed)
      : new URL(`http://${trimmed}`);
    return stripIpv6Brackets(parsed.hostname);
  } catch {
    return null;
  }
}

export function getAllowedConfiguredHostnames(): Set<string> {
  const allowed = new Set<string>();
  const appUrl = process.env.APP_URL?.trim();
  if (appUrl) {
    const h = parseHostnameToken(appUrl);
    if (h) allowed.add(h);
  }
  const extraOrigins = process.env.ZINC_ALLOWED_ORIGINS?.trim();
  if (extraOrigins) {
    for (const token of extraOrigins.split(',')) {
      const h = parseHostnameToken(token);
      if (h) allowed.add(h);
    }
  }
  return allowed;
}

export function isAllowedCorsOrigin(origin: string | undefined): boolean {
  if (origin === undefined) return true; // Mesmo host sem Origin, curl ou fastify.inject
  if (!origin || origin === 'null') return false; // Bloqueia origem null (<iframe sandbox> / file://)
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    const host = stripIpv6Brackets(parsed.hostname);
    if (!host) return false;

    const configuredHosts = getAllowedConfiguredHostnames();
    if (net.isIP(host) !== 0) {
      return isPrivateOrLoopbackIp(host) || configuredHosts.has(host);
    }

    if (host === 'localhost' || host.endsWith('.local')) {
      return true;
    }
    if (configuredHosts.has(host)) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function isSameServerHostOrigin(
  origin: string,
  requestHost: string | undefined,
): boolean {
  if (!origin || origin === 'null' || !requestHost) return false;
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    const cleanServerHost = requestHost.split(',')[0]?.trim().toLowerCase() ?? '';
    return Boolean(cleanServerHost) && parsed.host.toLowerCase() === cleanServerHost;
  } catch {
    return false;
  }
}
