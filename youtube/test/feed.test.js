'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { parseFeed, normalizeTitle, decodeEntities } = require('../lib/feed');

const fixture = fs.readFileSync(path.join(__dirname, 'fixtures', 'feed-2026-11-27.xml'), 'utf8');

test('parses 15 entries from the saved feed', () => {
  const e = parseFeed(fixture);
  assert.strictEqual(e.length, 15);
  assert.strictEqual(e[0].videoId, '1-DZtMzLwo8');
  assert.strictEqual(e[0].views, 0);
  assert.strictEqual(e[0].likes, 0);
  assert.strictEqual(e.find(x => x.videoId === 'womtwBjKzyk').views, 5);
  assert.match(e[0].published, /^2026-11-27T/);
});

test('normalizes titles', () => {
  assert.strictEqual(normalizeTitle('Judah Sets the Pace | ChoZen Friday Tribal Sherpa #Shorts'),
    'judah sets the pace chozen friday tribal sherpa');
  assert.strictEqual(normalizeTitle(decodeEntities("You Don&#39;t Need")), 'you don t need');
});

test('decodes entities', () => {
  assert.strictEqual(decodeEntities('A &amp; B &quot;C&quot;'), 'A & B "C"');
  assert.strictEqual(decodeEntities('&#x27;x&#39;'), "'x'");
  assert.strictEqual(decodeEntities('&bogus;'), '&bogus;');
});

test('empty feed and missing statistics', () => {
  assert.deepStrictEqual(parseFeed('<feed></feed>'), []);
  const e = parseFeed('<feed><entry><yt:videoId>abc</yt:videoId><title>T &amp; U</title><published>2026-01-01T00:00:00+00:00</published></entry></feed>');
  assert.strictEqual(e[0].views, null);
  assert.strictEqual(e[0].likes, null);
  assert.strictEqual(e[0].title, 'T & U');
});

test('out-of-range numeric entities are left as text', () => {
  assert.strictEqual(decodeEntities('a&#99999999;b'), 'a&#99999999;b');
  assert.strictEqual(parseFeed('<feed><entry><yt:videoId>q</yt:videoId><title>x&#99999999;</title></entry></feed>')[0].title, 'x&#99999999;');
});
