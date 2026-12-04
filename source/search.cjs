'use strict';

const { webUrl } = require('./state.cjs');
const { siteShortcut } = require('./destinations.cjs');
const { isSerbian } = require('./instant-answer.cjs');
const { isPriceQuery, extractOffers } = require('./price-answer.cjs');
const webLimit = 16;

function plain(value, limit) {
  if (typeof value !== 'string') return '';
  const text = value.replace(/<[^>]*>/g, '').replace(/&(?:amp|quot|lt|gt|apos|nbsp);/g, (token) =>
    ({ '&amp;': '&', '&quot;': '"', '&lt;': '<', '&gt;': '>', '&apos;': "'", '&nbsp;': ' ' })[token])
    .replace(/\s+/g, ' ').trim();
  if (text.length <= limit) return text;
  const clip = text.slice(0, limit - 1);
  const boundary = clip.lastIndexOf(' ');
  return (boundary > limit * 0.75 ? clip.slice(0, boundary) : clip).trimEnd() + '…';
}

function result(url, title, description, source) {
  const address = webUrl(url);
  return address && { url: address, title: plain(title, 180) || new URL(address).hostname,
    description: plain(description, 260), source };
}

function localResults(query, state) {
  const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const candidates = new Map();
  const add = (page) => {
    const url = webUrl(page.url);
    if (url && !candidates.has(url)) candidates.set(url, page);
  };
  state.bookmarks.forEach(add);
  state.tabs.forEach((tab) => tab.history.forEach(add));
  state.importedHistory?.forEach(add);
  return [...candidates.values()].map((page) => {
    const title = page.title.toLocaleLowerCase();
    const address = page.url.toLocaleLowerCase();
    if (!words.every((word) => title.includes(word) || address.includes(word))) return null;
    return { page, rank: words.reduce((score, word) => score + (title.includes(word) ? 3 : 1), 0) };
  }).filter(Boolean).sort((a, b) => b.rank - a.rank).slice(0, 4)
    .map(({ page }) => result(page.url, page.title, '', 'Your tabs and bookmarks'));
}

async function responseText(request, url, options, signal, timeout) {
  const reply = await request(url, { ...options, signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]),
    redirect: 'error', credentials: 'omit', cache: 'no-store' });
  if (!reply.ok || !reply.body) throw new Error('Search provider is unavailable');
  let length = 0;
  const chunks = [];
  for await (const chunk of reply.body) {
    length += chunk.length;
    if (length > 768 * 1024) throw new Error('Search response is too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function exaPayload(body) {
  if (body.trimStart().startsWith('{')) return JSON.parse(body);
  // The public MCP server can return JSON-RPC in an HTTP event stream.
  for (const event of body.split(/\r?\n\r?\n/)) {
    const data = event.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5)).join('\n').trim();
    if (!data || data === '[DONE]') continue;
    const message = JSON.parse(data);
    if (message?.id === 1) return message;
  }
  return null;
}

function exaResult(url, title, highlights, priceQuery) {
  const rows = highlights.replace(/\*\*|__/g, '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const lines = rows.filter((line) => !/^#{1,6}\s+/u.test(line))
    .map((line) => plain(line.replace(/^[>*-]+\s+/u, ''), 300))
    .filter((line) => line && !/^[-:| ]+$/u.test(line));
  const paragraphs = lines.filter((line) => line.length >= 65);
  const item = result(url, title, paragraphs[0] || lines.join(' '), 'Exa');
  if (!item) return null;
  if (paragraphs.length > 1) {
    item.passages = paragraphs.slice(0, 5);
    item.evidence = plain(paragraphs.slice(0, 2).join(' '), 430);
  }
  if (priceQuery) {
    item.offers = extractOffers(item.title, rows);
    if (item.offers.length) item.evidence = plain(item.offers.map((offer) => `${offer.label} — ${offer.display}`).join(' · '), 430);
  }
  return item;
}

function exaItems(payload, query) {
  if (payload?.error || !payload?.result || payload.result.isError) throw new Error('Web index unavailable');
  const priceQuery = isPriceQuery(query);
  const structured = payload.result.structuredContent?.results;
  if (Array.isArray(structured)) {
    return structured.slice(0, webLimit).map((item) => exaResult(item?.url, item?.title,
      [item?.description, ...[].concat(item?.highlights || []), item?.text].filter((value) => typeof value === 'string').join('\n'), priceQuery)).filter(Boolean);
  }
  const content = payload.result.content;
  if (!Array.isArray(content)) throw new Error('Unexpected web search response');
  const items = [];
  for (const entry of content) {
    const text = entry?.type === 'text' && entry.text;
    if (typeof text !== 'string') continue;
    const matches = [...text.matchAll(/^Title:[ \t]*(.*?)\r?\nURL:[ \t]*(\S+)[ \t]*\r?$/gm)];
    for (const [index, match] of matches.entries()) {
      const details = text.slice(match.index + match[0].length, matches[index + 1]?.index);
      const highlights = details.match(/^(?:Highlights|Text|Snippet):[ \t]*/m);
      const body = highlights ? details.slice(highlights.index + highlights[0].length) : '';
      const item = exaResult(match[2], match[1], body, priceQuery);
      if (item) items.push(item);
      if (items.length >= webLimit) return items;
    }
  }
  return items;
}

async function exa(request, query, signal, limit = webLimit, timeout = 4300) {
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call',
    params: { name: 'web_search_exa', arguments: { query, numResults: limit } } });
  const response = await responseText(request, 'https://mcp.exa.ai/mcp', {
    method: 'POST', body, headers: { Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json' }
  }, signal, timeout);
  return exaItems(exaPayload(response), query);
}

async function marginalia(request, query, signal) {
  const url = new URL('https://api2.marginalia-search.com/search');
  url.search = new URLSearchParams({ query, count: '12', dc: '2', nsfw: '1' }).toString();
  const value = JSON.parse(await responseText(request, url.href, { headers: { 'API-Key': 'public', Accept: 'application/json' } }, signal, 2700));
  if (!Array.isArray(value.results)) throw new Error('Unexpected web search response');
  return value.results.slice(0, 12).map((item) => result(item?.url, item?.title, item?.description, 'Marginalia')).filter(Boolean);
}

async function wikipedia(request, query, signal) {
  const host = isSerbian(query) ? 'sr.wikipedia.org' : 'en.wikipedia.org';
  const url = new URL(`https://${host}/w/rest.php/v1/search/page`);
  url.search = new URLSearchParams({ q: query, limit: '5' }).toString();
  const value = JSON.parse(await responseText(request, url.href,
    { headers: { Accept: 'application/json', 'User-Agent': 'Nivo/' + require('./package.json').version + ' (personal desktop browser search)' } }, signal, 2700));
  if (!Array.isArray(value.pages)) throw new Error('Unexpected Wikipedia search response');
  return value.pages.slice(0, 5).map((item) => typeof item?.key === 'string' && result(`https://${host}/wiki/${encodeURIComponent(item.key)}`,
    item.title, item.description || item.excerpt, 'Wikipedia')).filter(Boolean);
}

function focusedQuestion(query) {
  const stripped = query.replace(/^\s*(?:what (?:is|are|was|were)|who (?:is|was|were)|define|explain|šta (?:je|su)|sta (?:je|su)|шта (?:је|су)|objasni|објасни)\s+/iu, '')
    .replace(/[?.!]+$/u, '').trim();
  return stripped.length >= 3 ? stripped : query;
}

async function encyclopedia(request, query, signal) {
  const host = isSerbian(query) ? 'sr.wikipedia.org' : 'en.wikipedia.org';
  const url = new URL(`https://${host}/w/api.php`);
  url.search = new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', generator: 'search',
    gsrsearch: focusedQuestion(query), gsrlimit: '4', gsrnamespace: '0', prop: 'extracts|info', inprop: 'url',
    exintro: '1', explaintext: '1', exchars: '800', exlimit: '4', redirects: '1' });
  const value = JSON.parse(await responseText(request, url.href, { headers: { Accept: 'application/json',
    'User-Agent': 'Nivo/' + require('./package.json').version + ' (personal desktop browser search)' } }, signal, 2800));
  const pages = value.query?.pages;
  if (!Array.isArray(pages)) return [];
  return pages.filter((page) => typeof page?.title === 'string').sort((a, b) => (a.index ?? 10) - (b.index ?? 10)).flatMap((page) => {
    const url = `https://${host}/wiki/${encodeURIComponent(page.title.replace(/ /g, '_'))}`;
    const item = result(url, page.title, page.extract, 'Wikipedia');
    if (!item) return [];
    item.evidence = plain(page.extract, 520);
    if (item.evidence) item.passages = [item.evidence];
    return [item];
  });
}

async function supplementalResults(request, query, signal) {
  if (isPriceQuery(query)) {
    const terms = isSerbian(query) ? ' aktuelne ponude cena EUR RSD oglasi' : ' current prices retailers listings';
    return exa(request, query.slice(0, 215).replace(/[?]+$/u, '') + terms, signal, 12, 3100).catch(() => []);
  }
  return encyclopedia(request, query, signal).catch(() => []);
}

function isReference(item) {
  const host = new URL(item.url).hostname;
  return host === 'wikipedia.org' || host.endsWith('.wikipedia.org');
}

async function webResults(request, query, signal) {
  const primary = await exa(request, query, signal).catch(() => null);
  if (signal.aborted || primary?.some((item) => !isReference(item))) return { items: primary || [], unavailable: false };
  const [fallback, reference] = await Promise.all([
    marginalia(request, query, signal).catch(() => null), wikipedia(request, query, signal).catch(() => [])
  ]);
  return { items: [...(primary || []), ...(fallback || []), ...reference], unavailable: primary === null && fallback === null };
}

function resultKey(value) {
  const url = new URL(value);
  for (const key of [...url.searchParams.keys()]) {
    if (/^(utm_|fbclid$|gclid$)/i.test(key)) url.searchParams.delete(key);
  }
  return url.host.replace(/^www\./, '') + url.pathname.replace(/\/$/, '') + url.search;
}

function mergeResults(primary, extra) {
  const combined = new Map(primary.map((item) => [resultKey(item.url), item]));
  for (const item of extra) {
    const key = resultKey(item.url);
    const before = combined.get(key);
    if (!before) { combined.set(key, item); continue; }
    if (!item.evidence && !item.offers?.length) continue;
    combined.set(key, { ...before, description: before.description || item.description,
      evidence: (item.evidence?.length || 0) > (before.evidence?.length || 0) ? item.evidence : before.evidence,
      passages: [...new Set([...(before.passages || []), ...(item.passages || [])])].slice(0, 7),
      offers: [...(before.offers || []), ...(item.offers || [])].slice(0, 16) });
  }
  return [...combined.values()].slice(0, 32);
}

function groupResults(shortcut, local, online = [], popular = []) {
  const seen = new Set(shortcut ? [shortcut, ...(shortcut.links || [])].map((item) => resultKey(item.url)) : []);
  const take = (entries, limit) => {
    const group = [];
    for (const item of entries) {
      const key = resultKey(item.url);
      if (seen.has(key)) continue;
      seen.add(key);
      group.push(item);
      if (group.length >= limit) break;
    }
    return group;
  };
  return {
    popular: take(popular, 6),
    web: take(online.filter((item) => !isReference(item)), webLimit),
    local: take(local, 4),
    reference: take(online.filter(isReference), 4)
  };
}

module.exports = { siteShortcut, localResults, webResults, supplementalResults, mergeResults, groupResults };
