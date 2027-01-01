import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';
import { createClient } from '@sanity/client';

const DAY = 86_400_000;
const RENEWAL_INTERVAL = 45 * DAY;
const LEASE = 5 * 60_000;

// Use the original high-entropy token to isolate each connection. Reconnecting
// with a different token automatically starts a new document and key.
export function createTokenStore(sanity, seed) {
  if (!seed) throw new Error('Missing Instagram token');
  const id = 'instagramToken.' + createHash('sha256').update(seed).digest('hex');
  const key = hkdfSync('sha256', seed, id, 'star-sweets/instagram/v1', 32);

  function encrypt(token) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const data = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
  }

  function decrypt(doc) {
    if (!doc?.encryptedToken) return seed;
    const bytes = Buffer.from(doc.encryptedToken, 'base64');
    const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
    decipher.setAuthTag(bytes.subarray(12, 28));
    return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8');
  }

  async function renew({ issuedAt, now = Date.now(), request = fetch } = {}) {
    let doc = await sanity.getDocument(id);
    if (!doc) {
      const start = Date.parse(issuedAt);
      if (!Number.isFinite(start) || start > now) throw new Error('Invalid Instagram token issue date');
      doc = await sanity.createIfNotExists({
        _id: id, _type: 'instagramToken', nextRenewal: start + RENEWAL_INTERVAL,
      });
    }
    if (!Number.isFinite(doc.nextRenewal)) throw new Error('Invalid Instagram renewal date');
    if (now < doc.nextRenewal) return { status: 'scheduled', nextRenewal: doc.nextRenewal };
    if (doc.leaseUntil > now) return { status: 'busy' };

    let claim;
    try {
      claim = await sanity.patch(id).ifRevisionId(doc._rev).set({ leaseUntil: now + LEASE }).commit();
    } catch (error) {
      if (error.statusCode === 409) return { status: 'busy' };
      throw error;
    }

    // The lease expires even if the function stops. Leave the last token and
    // due date untouched on failure so the next daily check can retry.
    const { token, lifetime } = await refreshToken(decrypt(doc), request);
    const expiresAt = now + lifetime;
    // Vercel can run at different minutes within the scheduled hour. Count
    // calendar days so an earlier invocation on day 45 still renews.
    const today = Math.floor(now / DAY) * DAY;
    const nextRenewal = Math.min(today + RENEWAL_INTERVAL, expiresAt - DAY);
    await sanity.patch(id).ifRevisionId(claim._rev).set({
      encryptedToken: encrypt(token), refreshedAt: now, expiresAt, nextRenewal, leaseUntil: 0,
    }).commit();
    return { status: 'renewed', nextRenewal };
  }

  return { read: async () => decrypt(await sanity.getDocument(id)), renew };
}

async function refreshToken(token, request) {
  const url = new URL('https://graph.instagram.com/refresh_access_token');
  url.searchParams.set('grant_type', 'ig_refresh_token');
  url.searchParams.set('access_token', token);
  // Meta requires a query parameter. Never forward the URL or raw errors to logs.
  let response;
  try {
    response = await request(url, { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(10_000) });
  } catch {
    throw new Error('Instagram refresh request failed');
  }
  if (!response.ok) throw new Error(`Instagram refresh failed (${response.status})`);
  const data = await response.json().catch(() => null);
  const lifetime = data?.expires_in * 1000;
  if (typeof data?.access_token !== 'string' || !data.access_token.trim() ||
      !Number.isSafeInteger(data.expires_in) || lifetime <= 2 * DAY) {
    throw new Error('Invalid Instagram refresh response');
  }
  return { token: data.access_token.trim(), lifetime };
}

export function websiteTokenStore(seed) {
  return createTokenStore(websiteSanityClient(), seed);
}

export function websiteSanityClient() {
  const projectId = import.meta.env.SANITY_PROJECT_ID;
  const token = import.meta.env.SANITY_WRITE_TOKEN;
  if (!projectId || !token) throw new Error('Missing Sanity token store configuration');
  return createClient({
    projectId,
    dataset: import.meta.env.SANITY_DATASET || 'production',
    apiVersion: import.meta.env.SANITY_API_VERSION || '2024-01-01',
    useCdn: false,
    token,
  });
}
