'use strict';

const { fold } = require('./destinations.cjs');
const { isSerbian } = require('./instant-answer.cjs');
const currencyQuery = /\b(?:cena|cene|cijena|cijene|cenovnik|kosta|kostaju|price|prices|pricing|cost|costs)\b|^how much (?:is|are)\b(?!.*\b(?:weight|height|water|rain|time|space|seconds|meters|metres|grams)\b)/u;
const qualifiers = new Set(('price prices pricing cost costs cena cene cijena cijene cenovnik how much about average approximate ' +
  'around range estimate koliko kolko kolika kolike kosta kostaju je su what does it is otprilike okvirno raspon prosecno od do za the and of for ' +
  'buy kupovina kupiti kupim prodaja oglasi ponude u in near novo nov novog polovno polovan used new eur usd rsd srbija srbiji serbia usa').split(' '));

function isPriceQuery(query) { return currencyQuery.test(fold(query)); }

function terms(query) {
  return [...new Set(fold(query).split(' ').filter((word) => !qualifiers.has(word) && (word.length >= 2 || /^\d+$/u.test(word))))];
}

const amount = '\\d{1,9}(?:[.,\\u00a0 ]\\d{3}){0,3}(?:[.,]\\d{1,2})?';
const suffix = 'EUR|RSD|USD|GBP|BAM|CHF|CAD|AUD|evra|eura|din(?:ara|ar)?\\.?|€|£';
const prefix = 'EUR|RSD|USD|GBP|CHF|CAD|AUD|US\\$|CA\\$|AU\\$|€|£|\\$';
const money = new RegExp(`(?<![\\p{L}\\d.,+-])(?:(${amount})\\s*(${suffix})|(${prefix})\\s*(${amount}))(?![\\p{L}\\d]|[.,]\\d)`, 'giu');

function numeric(value) {
  const clean = value.replace(/[\s\u00a0]/gu, '');
  const decimal = clean.match(/[.,](\d{1,2})$/u);
  return decimal ? Number(clean.slice(0, decimal.index).replace(/[.,]/gu, '') + '.' + decimal[1]) : Number(clean.replace(/[.,]/gu, ''));
}

function currencies(line) {
  return [...line.matchAll(money)].flatMap((match) => {
    const shown = (match[2] || match[3]).toUpperCase().replace(/\.$/u, '');
    const code = { '€': 'EUR', EVRA: 'EUR', EURA: 'EUR', '£': 'GBP', 'US$': 'USD', 'CA$': 'CAD', 'AU$': 'AUD',
      DIN: 'RSD', DINAR: 'RSD', DINARA: 'RSD' }[shown] || shown;
    const value = numeric(match[1] || match[4]);
    if (!Number.isFinite(value) || value <= 0 || value > 10000000000) return [];
    const adjacent = fold(line.slice(Math.max(0, match.index - 26), match.index + match[0].length + 23));
    const period = /\b(?:mesecno|monthly|per month|mo)\b/u.test(adjacent) ? 'month'
      : /\b(?:godisnje|yearly|per year|annually|yr)\b/u.test(adjacent) ? 'year' : '';
    return [{ value, code, period, display: match[0].trim() }];
  });
}

const header = /^#{1,5}\s+(.+)$/u;
const priceContext = /\b(?:cena|cene|cijena|price|now|cost|listed at|od samo|prodajem|sell for|kupite|prodajna)\b/u;
const fees = /\b(?:dostav[aeu]|postarina|shipping|delivery|discount|popust|rate|rata|down payment|saving|savings)\b/u;

function extractOffers(title, rows) {
  const output = [];
  const seen = new Set();
  let heading;
  let headingIndex = -100;
  for (const [index, line] of rows.slice(0, 300).entries()) {
    const label = line.match(header)?.[1];
    if (label) { heading = label; headingIndex = index; continue; }
    if (line.length > 550 || fees.test(fold(line))) continue;
    const hits = currencies(line);
    if (hits.length !== 1) continue;
    const offer = hits[0];
    const nextHeading = rows[index + 1]?.match(header)?.[1];
    const repeated = nextHeading && rows.slice(index + 2, index + 5).some((row) => currencies(row)
      .some((candidate) => candidate.code === offer.code && candidate.value === offer.value));
    const pure = line.replace(offer.display, '').trim().length < 2;
    const explicit = priceContext.test(fold(line));
    if (!repeated && !pure && !explicit) continue;
    const product = (repeated ? nextHeading : (heading && index - headingIndex <= 9 ? heading : title)).slice(0, 140);
    const key = `${fold(product)}:${offer.code}:${offer.value}:${offer.period}`;
    if (seen.has(key)) continue;
    seen.add(key);
    output.push({ ...offer, label: product, context: line.slice(0, 180), priority: repeated ? 3 : pure ? 2 : 1 });
  }
  return output.sort((a, b) => b.priority - a.priority).slice(0, 8);
}

function relevant(target, text) {
  const source = new Set(fold(text).split(' '));
  const matches = target.filter((word) => source.has(word) || (!/^\d/u.test(word) && word.length >= 4 &&
    [...source].some((candidate) => candidate.length >= 4 && candidate.slice(0, 3) === word.slice(0, 3))));
  return matches.length >= Math.ceil(target.length * 0.65) && target.filter((term) => /^(?:\d|pro$|max$|plus$|mini$|ultra$|lite$)/u.test(term))
    .every((term) => source.has(term));
}

function comparableOffers(query, documents) {
  const target = terms(query);
  if (!target.length) return [];
  const grouped = new Map();
  const seen = new Set();
  for (const item of documents.slice(0, 24)) {
    const providers = item.offers?.length ? item.offers : extractOffers(item.title, [item.description || '']);
    for (const offer of providers) {
      const identity = offer.label || item.title;
      const context = (offer.context || '').replace(offer.display, '');
      const matches = relevant(target, `${identity} ${context}`) ||
        (offer.priority >= 2 && relevant(target, `${item.title} ${identity} ${context}`));
      if (!matches) continue;
      const name = fold(identity);
      const key = [name, offer.code, offer.value, offer.period].join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      const market = offer.code + '|' + offer.period + (offer.code === '$' ? '|' + new URL(item.url).hostname : '');
      if (!grouped.has(market)) grouped.set(market, []);
      grouped.get(market).push({ ...offer, item });
    }
  }
  return [...grouped.values()].sort((a, b) => b.length - a.length || b[0].priority - a[0].priority)[0] || [];
}

function estimatePrice(query, documents) {
  const offers = comparableOffers(query, documents);
  if (!offers.length) return null;
  const ranked = offers.sort((a, b) => a.value - b.value);
  const first = ranked[0];
  const last = ranked.at(-1);
  const sr = isSerbian(query);
  const format = new Intl.NumberFormat(sr ? 'sr-Latn-RS' : 'en-US', {
    maximumFractionDigits: 2, ...(first.code === '$' ? {} : { style: 'currency', currency: first.code, currencyDisplay: 'code' })
  });
  const display = (value) => (first.code === '$' ? '$' : '') + format.format(value);
  const sources = [];
  function cite(offer) {
    const found = sources.find((source) => source.url === offer.item.url);
    if (found) return `[${found.number}]`;
    sources.push({ number: sources.length + 1, url: offer.item.url, title: offer.item.title });
    return `[${sources.length}]`;
  }
  const low = cite(first);
  const period = first.period === 'month' ? (sr ? ' mesečno' : ' per month') : first.period === 'year' ? (sr ? ' godišnje' : ' per year') : '';
  let text;
  if (first.value !== last.value && ranked.length > 1) {
    const high = cite(last);
    const range = `${display(first.value)}${period} ${low} – ${display(last.value)}${period} ${high}`;
    text = sr ? `Oko ${range} u ${ranked.length} pronađenih ponuda. Cena zavisi od konkretne ponude.`
      : `About ${range} across ${ranked.length} listings found. Prices vary by offer.`;
  } else {
    text = sr ? `Jedna pronađena cena je ${display(first.value)}${period} za „${first.label}“. ${low}`
      : `One listed price is ${display(first.value)}${period} for “${first.label}”. ${low}`;
  }
  return { phase: 'quick', label: ranked.length > 1 && first.value !== last.value ? 'Price range from listings' : 'Price from a listing',
    text, sources, price: true, offers: ranked.length };
}

module.exports = { isPriceQuery, extractOffers, estimatePrice };
