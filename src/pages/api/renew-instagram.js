import { websiteTokenStore } from '../../lib/instagramToken.js';

export const prerender = false;

export async function GET({ request }) {
  const headers = { 'Cache-Control': 'no-store' };
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return new Response('Unauthorized', { status: 401, headers });
  }

  try {
    const store = websiteTokenStore(import.meta.env.INSTAGRAM_ACCESS_TOKEN?.trim());
    const result = await store.renew({ issuedAt: process.env.INSTAGRAM_TOKEN_ISSUED_AT });
    console.info('Instagram renewal:', result.status, result.nextRenewal ? new Date(result.nextRenewal).toISOString() : '');
    return Response.json(result, { headers });
  } catch {
    console.error('Instagram renewal failed. Check Meta access and Sanity permissions. Retrying at the next scheduled run.');
    return new Response('Instagram renewal failed', { status: 500, headers });
  }
}
