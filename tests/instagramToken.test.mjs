import assert from 'node:assert/strict';
import test from 'node:test';
import { createInstagramClient } from '../src/lib/instagram.js';
import { createTokenStore } from '../src/lib/instagramToken.js';
import { GET } from '../src/pages/api/renew-instagram.js';

const issuedAt = '2027-01-01';
const day = 86_400_000;
const due = Date.parse('2027-02-15T00:00:00Z');
const fresh = (access_token) => Response.json({ access_token, expires_in: 5_183_944 });

function memorySanity() {
  const docs = new Map();
  let rev = 0;
  function write(doc) {
    const next = { ...doc, _rev: String(++rev) };
    docs.set(doc._id, next);
    return next;
  }
  return {
    docs,
    async getDocument(id) { return docs.get(id); },
    async createIfNotExists(doc) { return docs.get(doc._id) ?? write(doc); },
    patch(id) {
      return {
        ifRevisionId(revision) { this.rev = revision; return this; },
        set(fields) { this.fields = fields; return this; },
        async commit() {
          const doc = docs.get(id);
          if (doc._rev !== this.rev) throw Object.assign(new Error('Conflict'), { statusCode: 409 });
          return write({ ...doc, ...this.fields });
        },
      };
    },
  };
}

test('renews after 45 days, persists across deployments, and uses the rotated token next time', async () => {
  const sanity = memorySanity();
  const store = createTokenStore(sanity, 'original-key');
  assert.equal(await store.read(), 'original-key');
  assert.deepEqual(await store.renew({ issuedAt, now: due - 1, request: assert.fail }),
    { status: 'scheduled', nextRenewal: due });
  const result = await store.renew({ issuedAt, now: due, request(url, options) {
    assert.equal(url.origin + url.pathname, 'https://graph.instagram.com/refresh_access_token');
    assert.equal(url.searchParams.get('grant_type'), 'ig_refresh_token');
    assert.equal(url.searchParams.get('access_token'), 'original-key');
    assert.equal(options.redirect, 'error');
    return fresh('replacement-key');
  } });
  assert.deepEqual(result, { status: 'renewed', nextRenewal: due + 45 * day });
  const [doc] = sanity.docs.values();
  assert.match(doc._id, /^instagramToken\./);
  assert.doesNotMatch(JSON.stringify(doc), /original-key|replacement-key/);
  const afterDeploy = createTokenStore(sanity, 'original-key');
  assert.equal(await afterDeploy.read(), 'replacement-key');
  await afterDeploy.renew({ now: due + 45 * day, request(url) {
    assert.equal(url.searchParams.get('access_token'), 'replacement-key');
    return fresh('another-key');
  } });
  assert.equal(await store.read(), 'another-key');
  assert.equal(await createTokenStore(sanity, 'reconnected-key').read(), 'reconnected-key');
  doc.encryptedToken = 'corrupt';
  sanity.docs.set(doc._id, doc);
  await assert.rejects(store.read);
});

test('the next renewal stays on day 45 when Vercel runs earlier in the hour', async () => {
  const store = createTokenStore(memorySanity(), 'original-key');
  const request = () => fresh('rotated-key');
  await store.renew({ issuedAt, now: due + 9.5 * 3_600_000, request });
  const result = await store.renew({ now: due + 45 * day + 9 * 3_600_000, request });
  assert.equal(result.status, 'renewed');
});

test('only one concurrent invocation calls Meta and repeated checks do nothing', async () => {
  const store = createTokenStore(memorySanity(), 'original-key');
  let count = 0;
  const run = () => store.renew({ issuedAt, now: due, request() { count++; return fresh('new-key'); } });
  const results = await Promise.all([run(), run()]);
  assert.deepEqual(results.map(r => r.status).sort(), ['busy', 'renewed']);
  assert.equal((await run()).status, 'scheduled');
  assert.equal(count, 1);
});

test('failed or malformed responses keep the current token and allow daily retries without leaking secrets', async () => {
  const store = createTokenStore(memorySanity(), 'original-key');
  const requests = [
    async url => { throw new Error(String(url)); },
    () => Response.json({ error: 'original-key' }, { status: 401 }),
    () => new Response('original-key'),
    () => fresh(' '),
    () => Response.json({ access_token: 'new-key' }),
  ];
  await store.renew({ issuedAt, now: due, request: () => fresh('current-key') });
  let now = due + 45 * day;
  for (const request of requests) {
    await assert.rejects(store.renew({ now, request }), error => !/key|access_token/.test(error.message));
    assert.equal(await store.read(), 'current-key');
    now += day;
  }
  await store.renew({ now, request: () => fresh('recovered-key') });
  assert.equal(await store.read(), 'recovered-key');
});

test('gallery picks up the renewed token when its existing 15-minute post cache expires', async () => {
  let now = due - 1;
  const store = createTokenStore(memorySanity(), 'original-key');
  const headers = [];
  const posts = createInstagramClient({
    accessToken: 'original-key', readToken: store.read, now: () => now,
    request(url, options) {
      headers.push(options.headers.Authorization);
      return Response.json({ data: [] });
    },
  });
  await posts();
  await store.renew({ now: due, issuedAt, request: () => fresh('new-key') });
  await posts();
  now += 900_000;
  await posts();
  assert.deepEqual(headers, ['Bearer original-key', 'Bearer new-key']);
});

test('cron rejects missing configuration and unauthenticated requests before any external call', async t => {
  const previous = process.env.CRON_SECRET;
  t.after(() => {
    if (previous === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = previous;
  });
  const invoke = authorization => GET({ request: new Request('https://example.com/api/renew-instagram', {
    headers: { authorization },
  }) });
  delete process.env.CRON_SECRET;
  assert.equal((await invoke('Bearer undefined')).status, 401);
  process.env.CRON_SECRET = 'test-only';
  const response = await invoke('Bearer wrong');
  assert.equal(response.status, 401);
  assert.equal(response.headers.get('cache-control'), 'no-store');
});
