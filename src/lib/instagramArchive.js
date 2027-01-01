import { randomUUID } from 'node:crypto';
import { instagramPostKey } from './galleryVisibility.js';
import { mergeInstagramGalleryPosts } from './gallerySync.js';

const ARCHIVE = 'instagramGalleryArchive';
const SETTINGS = 'instagramGallerySettings';
const MAX_BYTES = 10 * 1024 * 1024;

// Only download media returned by Meta. Don't follow redirects or forward
// access tokens, post captions, or short-lived CDN URLs to Sanity.
export async function copyInstagramImage(sanity, post, request = fetch) {
  const url = new URL(post.imageUrl);
  if (url.protocol !== 'https:' || url.port || url.username || url.password ||
      !/(^|\.)(cdninstagram\.com|fbcdn\.net|instagram\.com)$/.test(url.hostname)) {
    throw new Error('Invalid Instagram media host');
  }
  const response = await request(url, { redirect: 'error', signal: AbortSignal.timeout(12_000) });
  const contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  const extension = new Map([['image/jpeg', 'jpg'], ['image/webp', 'webp'], ['image/png', 'png']]).get(contentType);
  if (!response.ok || !extension || Number(response.headers.get('content-length')) > MAX_BYTES) {
    throw new Error('Invalid Instagram image response');
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > MAX_BYTES) throw new Error('Instagram image too large');
    chunks.push(chunk);
  }
  if (!size) throw new Error('Empty Instagram image');
  const asset = await sanity.assets.upload('image', Buffer.concat(chunks), {
    filename: `instagram-${instagramPostKey(post.permalink)}.${extension}`,
    contentType,
  });
  return { _type: 'image', asset: { _type: 'reference', _ref: asset._id } };
}

export async function syncInstagramGallery(sanity, feed, copy = copyInstagramImage) {
  const [archive, settings, draft] = await sanity.getDocuments([ARCHIVE, SETTINGS, 'drafts.' + SETTINGS]);
  const saved = archive?.photos ?? [];
  const known = new Set(saved.map(photo => instagramPostKey(photo.permalink)));
  const missing = [];
  for (const post of feed) {
    const key = instagramPostKey(post.permalink);
    if (!key || known.has(key)) continue;
    missing.push(post);
    known.add(key);
  }

  const added = [];
  let failed = 0;
  // Keep uploads bounded and preserve Instagram order even when downloads finish out of order.
  for (let i = 0; i < missing.length; i += 3) {
    const batch = await Promise.allSettled(missing.slice(i, i + 3).map(async post => ({
      _key: randomUUID(),
      _type: 'instagramGalleryPhoto',
      permalink: post.permalink,
      isVideo: post.isVideo,
      image: await copy(sanity, post),
    })));
    for (const item of batch) {
      if (item.status === 'fulfilled') added.push(item.value);
      else failed++;
    }
  }

  // An editor may have an unpublished draft. Save the images independently,
  // and wait to add their controls until the draft is published or discarded.
  const photos = [...added, ...saved];
  // Keep removed entries out of the settings list. Only queue new imports
  // and photos that arrived while a draft was open.
  const pending = [...added, ...saved.filter(photo => photo.pending)];
  const controls = mergeInstagramGalleryPosts(settings?.posts, pending, randomUUID);
  const needsControls = !draft && controls.addedCount > 0;
  if (added.length || (!draft && pending.length)) {
    const transaction = sanity.transaction();
    const updated = photos.map(photo => ({
      ...photo, pending: Boolean(draft && pending.includes(photo)),
    }));
    if (archive) transaction.patch(ARCHIVE, patch => patch.ifRevisionId(archive._rev).set({ photos: updated }));
    else transaction.create({ _id: ARCHIVE, _type: ARCHIVE, photos: updated });
    if (needsControls) {
      if (settings) transaction.patch(SETTINGS, patch => patch.ifRevisionId(settings._rev).set({ posts: controls.posts }));
      else transaction.create({
        _id: SETTINGS, _type: SETTINGS, intro: 'Cakes and baked goods made for past celebrations.', posts: controls.posts,
      });
    }
    // A revision conflict cancels the entire write. The next run re-reads both documents.
    await transaction.commit();
  }
  return {
    checked: feed.length, copied: added.length, saved: photos.length, failed,
    controlsAdded: needsControls ? controls.addedCount : 0,
    waitingForDraft: Boolean(draft && controls.addedCount),
  };
}
