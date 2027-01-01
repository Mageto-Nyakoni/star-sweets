import { hotspotPosition, imagePosition } from './imageFraming.js';

export function instagramPostKey(value) {
  if (typeof value !== 'string') return null;

  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || !['instagram.com', 'www.instagram.com', 'm.instagram.com'].includes(url.hostname)) return null;

    const match = url.pathname.match(/^\/(?:p|reel|tv)\/([A-Za-z0-9_-]+)\/?$/);
    return match?.[1] ?? null;
  } catch {
    return null;
  }
}

export function applyInstagramGallerySettings(posts, settings) {
  const entries = new Map();
  for (const entry of Array.isArray(settings?.posts) ? settings.posts : []) {
    const key = instagramPostKey(entry?.postUrl);
    if (key) entries.set(key, entry);
  }

  return posts.flatMap((post) => {
    const entry = entries.get(instagramPostKey(post.permalink));
    if (entry?.isHidden) return [];
    return [{
      ...post,
      description: typeof entry?.description === 'string'
        ? entry.description.trim()
        : '',
      imagePosition: imagePosition({ x: entry?.focalPointX, y: entry?.focalPointY }),
    }];
  });
}

// Published controls determine display order and membership. An archived image
// without an entry (removed, or waiting for a draft) stays off the site.
export function galleryCards({ settings, photos, uploads }) {
  const images = new Map();
  for (const photo of photos ?? []) {
    const key = instagramPostKey(photo.permalink);
    if (key && photo.imageUrl) images.set(key, photo);
  }
  const ordered = [];
  for (const entry of settings?.posts ?? []) {
    const key = instagramPostKey(entry.postUrl);
    if (!images.has(key)) continue;
    ordered.push(images.get(key));
    images.delete(key);
  }
  const manual = (uploads ?? []).filter(photo => photo.imageUrl).map(photo => ({
    imageUrl: photo.imageUrl,
    imagePosition: hotspotPosition(photo.hotspot),
    description: photo.caption?.trim() || '',
    permalink: null,
    isVideo: false,
  }));
  return [...manual, ...applyInstagramGallerySettings(ordered, settings)];
}
