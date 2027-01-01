import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createClient } from '@sanity/client';
import { copyInstagramImage, syncInstagramGallery } from '../src/lib/instagramArchive.js';
import { GET } from '../src/pages/api/sync-instagram.js';

const first = { permalink: 'https://www.instagram.com/p/abc/', imageUrl: 'https://media.cdninstagram.com/abc?signature=temporary', isVideo: false };
const second = { ...first, permalink: 'https://www.instagram.com/reel/xyz/', isVideo: true };
const image = { _type: 'image', asset: { _type: 'reference', _ref: 'image-id' } };
const existing = { _key: 'keep', postUrl: first.permalink, description: 'Custom', isHidden: true, focalPointX: 75 };
const settingsId = 'instagramGallerySettings';
const archiveId = 'instagramGalleryArchive';

function memorySanity() {
  const docs = {
    [settingsId]: { _id: settingsId, _rev: 'rev1', intro: 'Intro', posts: [existing] },
  };
  // Exercise the same patch and transaction builder used in production.
  const client = createClient({ projectId: 'example', dataset: 'production', apiVersion: '2024-01-01', useCdn: false });
  const writes = [];
  return {
    docs, writes,
    getDocuments: async ids => ids.map(id => docs[id] ?? null),
    transaction() {
      const tx = client.transaction();
      tx.commit = async () => {
        const mutations = tx.serialize();
        for (const { patch } of mutations) {
          if (patch) assert.equal(patch.ifRevisionID, docs[patch.id]._rev);
        }
        for (const { create, patch } of mutations) {
          if (create) docs[create._id] = { ...create, _rev: 'rev2' };
          if (patch) Object.assign(docs[patch.id], patch.set);
        }
        writes.push(mutations);
      };
      return tx;
    },
  };
}

test('copies photos once, keeps edits and older images, and stores no CDN credentials or captions', async () => {
  const client = memorySanity();
  const result = await syncInstagramGallery(client, [second, first, { ...first, caption: 'private caption' }], async () => image);
  assert.equal(result.copied, 2);
  assert.equal(result.controlsAdded, 1);
  assert.equal(client.docs[settingsId].intro, 'Intro');
  assert.deepEqual(client.docs[settingsId].posts[1], existing);
  assert.equal(client.docs[archiveId].photos[0].isVideo, true);
  assert.doesNotMatch(JSON.stringify(client.docs), /temporary|private caption|cdninstagram/);
  client.docs[settingsId].posts.shift();
  await syncInstagramGallery(client, [second], assert.fail);
  await syncInstagramGallery(client, [], assert.fail);
  assert.equal(client.writes.length, 1);
  assert.equal(client.docs[archiveId].photos.length, 2);
  assert.equal(client.docs[settingsId].posts.length, 1);
});

test('archives during a draft without publishing edits and catches up even if the feed changes', async () => {
  const client = memorySanity();
  client.docs['drafts.' + settingsId] = { intro: 'private' };
  const result = await syncInstagramGallery(client, [second], async () => image);
  assert.equal(result.waitingForDraft, true);
  assert.equal(client.docs[settingsId].posts.length, 1);
  assert.deepEqual(client.docs['drafts.' + settingsId], { intro: 'private' });
  delete client.docs['drafts.' + settingsId];
  const next = await syncInstagramGallery(client, [], assert.fail);
  assert.equal(next.controlsAdded, 1);
  assert.equal(client.docs[settingsId].posts[0].postUrl, second.permalink);
  assert.equal(client.docs[archiveId].photos[0].pending, false);
});

test('one unavailable photo does not block the others and retries on the next run', async () => {
  const client = memorySanity();
  const result = await syncInstagramGallery(client, [first, second], async (_, post) => {
    if (post === first) throw new Error('unavailable');
    return image;
  });
  assert.equal(result.failed, 1);
  assert.equal(result.saved, 1);
  const next = await syncInstagramGallery(client, [first, second], async () => image);
  assert.equal(next.copied, 1);
  assert.equal(next.saved, 2);
});

test('only accepts bounded images from Meta media hosts and stores a Sanity reference', async () => {
  let uploads = 0;
  const client = { assets: { upload: async (type, buffer, options) => {
    assert.equal(type, 'image');
    assert.equal(options.filename, 'instagram-abc.jpg');
    assert.ok(Buffer.isBuffer(buffer));
    uploads++;
    return { _id: 'image-id' };
  } } };
  const copy = (imageUrl, request) => copyInstagramImage(client, { ...first, imageUrl }, request);
  for (const url of ['http://s.cdninstagram.com/', 'https://cdninstagram.com.example.org/', 'https://localhost/']) {
    await assert.rejects(copy(url, assert.fail), /host/);
  }
  await assert.rejects(copy(first.imageUrl, () => new Response('not a photo')), /response/);
  await assert.rejects(copy(first.imageUrl, () => new Response('', { headers: { 'content-type': 'image/jpeg', 'content-length': 12e6 } })));
  assert.deepEqual(await copy(first.imageUrl, (url, opts) => {
    assert.equal(opts.redirect, 'error');
    assert.equal(opts.headers, undefined);
    return new Response('bytes', { headers: { 'content-type': 'image/jpeg' } });
  }), image);
  assert.equal(uploads, 1);
});

test('anonymous website visitors cannot trigger writes', async () => {
  const response = await GET({ request: new Request('https://example.com/api/sync-instagram') });
  assert.equal(response.status, 401);
  assert.equal(response.headers.get('cache-control'), 'no-store');
});
