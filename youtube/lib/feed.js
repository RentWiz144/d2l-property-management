'use strict';
// Public YouTube upload feed: parsing and title normalization. No dependencies.

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodeEntities(s) {
  return String(s).replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (m, code) => {
    if (code[0] === '#') {
      const n = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isInteger(n) && n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
    }
    return Object.prototype.hasOwnProperty.call(NAMED, code) ? NAMED[code] : m;
  });
}

function normalizeTitle(title) {
  return decodeEntities(String(title))
    .toLowerCase()
    .replace(/#[\p{L}\p{N}_]+/gu, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tag(block, re) {
  const m = block.match(re);
  return m ? m[1] : null;
}

function numAttr(block, re) {
  const v = tag(block, re);
  return v === null ? null : Number(v);
}

function parseFeed(xml) {
  const out = [];
  const entries = String(xml).match(/<entry>[\s\S]*?<\/entry>/g) || [];
  for (const e of entries) {
    const videoId = tag(e, /<yt:videoId>([^<]+)<\/yt:videoId>/);
    if (!videoId) continue;
    out.push({
      videoId,
      title: decodeEntities(tag(e, /<title>([\s\S]*?)<\/title>/) || ''),
      published: tag(e, /<published>([^<]+)<\/published>/),
      views: numAttr(e, /<media:statistics[^>]*\bviews="(\d+)"/),
      likes: numAttr(e, /<media:starRating[^>]*\bcount="(\d+)"/),
    });
  }
  return out;
}

module.exports = { decodeEntities, normalizeTitle, parseFeed };
