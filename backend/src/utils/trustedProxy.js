import { isIP } from 'node:net';

export function parseTrustedProxyCidrs(value = '') {
  const raw = String(value || '').trim();
  if (!raw) return false;

  const entries = raw.split(',').map((entry) => entry.trim()).filter(Boolean);
  if (entries.length === 0) return false;

  return entries.map((entry) => {
    const parts = entry.split('/');
    if (parts.length > 2) throw new Error('TRUSTED_PROXY_CIDRS must contain explicit IP addresses or CIDRs.');
    const [address, prefix] = parts;
    const family = isIP(address);
    if (!family) throw new Error('TRUSTED_PROXY_CIDRS contains an invalid IP address.');

    if (prefix !== undefined) {
      if (!/^\d+$/.test(prefix)) throw new Error('TRUSTED_PROXY_CIDRS contains an invalid CIDR prefix.');
      const bits = Number(prefix);
      if (bits < 1 || bits > (family === 4 ? 32 : 128)) {
        throw new Error('TRUSTED_PROXY_CIDRS contains an out-of-range CIDR prefix.');
      }
    }
    return entry;
  });
}
