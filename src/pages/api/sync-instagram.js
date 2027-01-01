import { createInstagramClient } from '../../lib/instagram.js';
import { createTokenStore, websiteSanityClient } from '../../lib/instagramToken.js';
import { syncInstagramGallery } from '../../lib/instagramArchive.js';

export const prerender = false;

export async function GET({ request }) {
  const headers = { 'Cache-Control': 'no-store' };
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return new Response('Unauthorized', { status: 401, headers });
  }

  let stage = 'configuration';
  try {
    const sanity = websiteSanityClient();
    const store = createTokenStore(sanity, import.meta.env.INSTAGRAM_ACCESS_TOKEN?.trim());
    stage = 'reading credentials';
    const accessToken = await store.read();
    stage = 'reading Instagram';
    const posts = await createInstagramClient({ accessToken })();
    stage = 'saving to Sanity';
    const result = await syncInstagramGallery(sanity, posts);
    console.info('Instagram gallery sync', JSON.stringify(result));
    return Response.json(result, { status: result.failed ? 502 : 200, headers });
  } catch {
    console.error('Instagram gallery sync failed while ' + stage);
    return new Response('Gallery sync failed', { status: 502, headers });
  }
}
