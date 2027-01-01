import { createClient } from '@sanity/client';
import { createInstagramClient } from '../src/lib/instagram.js';
import { createTokenStore } from '../src/lib/instagramToken.js';
import { syncInstagramGallery } from '../src/lib/instagramArchive.js';

const seed = process.env.INSTAGRAM_ACCESS_TOKEN?.trim();
const token = process.env.SANITY_WRITE_TOKEN?.trim();
const projectId = process.env.SANITY_PROJECT_ID?.trim();
if (!seed || !token || !projectId) throw new Error('Configure the Instagram token and Sanity project and write token.');

const sanity = createClient({
  projectId,
  dataset: process.env.SANITY_DATASET || 'production',
  apiVersion: process.env.SANITY_API_VERSION || '2024-01-01',
  token,
  useCdn: false,
});
try {
  const accessToken = await createTokenStore(sanity, seed).read();
  const posts = await createInstagramClient({ accessToken })();
  const result = await syncInstagramGallery(sanity, posts);
  console.log(result);
  if (result.failed) process.exitCode = 1;
} catch {
  console.error('Gallery sync failed. Check Instagram access and Sanity write permissions, then retry.');
  process.exitCode = 1;
}
