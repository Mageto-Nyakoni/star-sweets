import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { parse, evaluate } from 'groq-js';
import { galleryCards } from '../src/lib/galleryVisibility.js';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');
const sanity = await read('../src/lib/sanity.js');
const orders = await read('../src/pages/api/orders.ts');
const queryFor = name => sanity.split('function ' + name + '()')[1].split('`')[1];
const run = async (query, dataset, params = {}) => (await evaluate(parse(query), { dataset, params })).get();
const photo = id => ({
  _id: id, _type: 'inspirationGallery', caption: id,
  image: { asset: { _ref: 'asset' }, hotspot: { x: 0.2, y: 0.8 } }, isActive: true,
});
const asset = { _id: 'asset', _type: 'sanity.imageAsset', url: 'https://cdn.sanity.io/images/example.jpg' };

test('published manual uploads stay out of both order pickers and API selections', async () => {
  const dataset = [
    asset, photo('cake'), { ...photo('cupcake'), inspirationFor: 'cupcake', tags: ['red'] },
    { ...photo('later'), tags: ['Gallery-Only'], sortOrder: 200 },
    { ...photo('first'), inspirationFor: 'cupcake', tags: ['pink', 'gallery-only'], sortOrder: 1 },
    { ...photo('off'), tags: ['gallery-only'], isActive: false },
  ];
  const gallery = galleryCards(await run(queryFor('fetchGallery'), dataset));
  assert.deepEqual(gallery.map(x => x.description), ['first', 'later']);
  assert.equal(gallery[0].permalink, null);
  assert.equal(gallery[0].imagePosition, '20% 80%');
  const form = await run(queryFor('fetchCakeOrderOptions'), dataset);
  assert.deepEqual(form.gallery.map(x => x.caption), ['cake']);
  assert.deepEqual(form.cupcakeGallery.map(x => x.caption), ['cupcake']);
  const validation = orders.split('`').find(q => q.includes('_id in $ids'));
  const allowed = await run(validation, dataset, { ids: dataset.map(x => x._id) });
  assert.deepEqual(allowed.map(x => x.caption), ['cake', 'cupcake']);
});

test('gallery renders saved photos in published order without Instagram, hidden entries, drafts or missing images', async () => {
  const link = id => 'https://www.instagram.com/p/' + id + '/';
  const dataset = [
    asset,
    { _id: 'instagramGalleryArchive', photos: ['a', 'b', 'c', 'removed'].map(id => ({
      permalink: link(id), image: photo(id).image, isVideo: id === 'c',
    })) },
    { _id: 'instagramGallerySettings', intro: 'Cakes', posts: [
      { postUrl: link('c'), description: 'Chocolate', focalPointX: 17 },
      { postUrl: link('b'), isHidden: true },
      { postUrl: link('missing') },
      { postUrl: link('a') },
    ] },
    { _id: 'drafts.instagramGallerySettings', intro: 'Unpublished', posts: [] },
  ];
  const gallery = await run(queryFor('fetchGallery'), dataset);
  const cards = galleryCards(gallery);
  assert.equal(gallery.settings.intro, 'Cakes');
  assert.deepEqual(cards.map(x => x.permalink), [link('c'), link('a')]);
  assert.equal(cards[0].imageUrl, asset.url);
  assert.equal(cards[0].imagePosition, '17% 50%');
  assert.equal(cards[0].isVideo, true);
  assert.equal(cards[0].description, 'Chocolate');
  assert.deepEqual(galleryCards({ photos: gallery.photos }), []);
  assert.doesNotMatch(await read('../src/pages/gallery.astro'), /fetchInstagramPosts|isInstagramConfigured|INSTAGRAM_ACCESS_TOKEN/);
});
