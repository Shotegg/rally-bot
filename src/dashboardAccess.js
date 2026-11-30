import { createHmac, timingSafeEqual } from 'node:crypto';
import { config } from './config.js';

const LIFETIME_MS = 12 * 60 * 60 * 1000;

function signature(payload) {
  return createHmac('sha256', config.dashboardToken).update(payload).digest('base64url');
}

export function createDashboardAccess(guildId) {
  const payload = Buffer.from(JSON.stringify({ guildId, expires: Date.now() + LIFETIME_MS })).toString('base64url');
  return `${payload}.${signature(payload)}`;
}

export function verifyDashboardAccess(token) {
  if (!config.dashboardToken) return null;
  const parts = String(token).split('.');
  if (parts.length !== 2) return null;
  const expected = Buffer.from(signature(parts[0]));
  const actual = Buffer.from(parts[1]);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    if (!config.guildIds.includes(payload.guildId) || !Number.isSafeInteger(payload.expires) || payload.expires <= Date.now()) return null;
    return payload;
  } catch { return null; }
}
