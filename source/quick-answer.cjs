'use strict';

const { fold } = require('./destinations.cjs');
const { isSerbian } = require('./instant-answer.cjs');
const { isPriceQuery, estimatePrice } = require('./price-answer.cjs');
const stops = new Set(['the', 'what', 'which', 'how', 'where', 'when', 'why', 'who', 'are', 'was', 'does', 'and', 'from', 'about', 'for',
  'koji', 'koja', 'koje', 'sta', 'kako', 'kada', 'gde', 'zasto', 'objasni', 'often', 'price', 'prices', 'cena', 'cene', 'cijena', 'koliko', 'kosta']);
const sentences = new Intl.Segmenter(undefined, { granularity: 'sentence' });
const generalQuestion = /^(?:what (?:is|are) |why (?:is|are|do|does|can) |how does |define |sta (?:je|su) |zasto |kako radi |objasni )/u;
const needsCurrentOrSensitive = /\b(?:price|prices|cost|how much|cena|cene|kostaju|kosta|today|now|current|latest|weather|news|president|dan(?:as|asnji)|vreme|prognoza|vesti|najnovije|predsednik|health|medical|medicine|dosage|poison|therapy|diagnosis|diabetes|drug|surgery|cancer|symptom|symptoms|pregnant|lecenje|lek|doza|simptom|rak|bolest|trudnoca|zdravlje|krv|law|legal|legislation|tax|investment|invest|stock|bank|zakon|porez|investicija|akcije|bomba|weapon|gun|explosive|gunpowder|steroids|hack|napad|password|lozinka|sifra)\b/u;

function isGeneralQuestion(query) { return generalQuestion.test(fold(query)); }

function mayAnswerWithoutSources(query) {
  const phrase = fold(query);
  return phrase.length <= 150 && isGeneralQuestion(query) && !isPriceQuery(query) && !needsCurrentOrSensitive.test(phrase) && !/\d/u.test(phrase);
}

function words(value) {
  return [...new Set(fold(value).split(' ').filter((word) => word.length >= 3 && !stops.has(word)))];
}

function hits(terms, reference) {
  return terms.filter((term) => reference.some((word) => word === term ||
    (word.length >= 4 && term.length >= 4 && word.slice(0, 3) === term.slice(0, 3)))).length;
}

function relevantEvidence(query, evidence) {
  if (!isGeneralQuestion(query)) return evidence;
  const terms = words(query).filter((word) => !['define', 'explain', 'radi'].includes(word));
  const needed = Math.max(1, Math.ceil(terms.length / 2));
  return evidence.filter((source) => hits(terms, words(source.title + ' ' + source.snippet)) >= needed);
}

function concise(text, limit = 244) {
  const plain = text.replace(/^[#>\s]+/u, '').replace(/\s+/gu, ' ').trim();
  if (plain.length <= limit) return plain;
  const cropped = plain.slice(0, limit - 1);
  const at = cropped.lastIndexOf(' ');
  return (at > 100 ? cropped.slice(0, at) : cropped) + '…';
}

function summary(text, from, label = 'Quick answer', price = false) {
  return { phase: 'quick', label, text, price, sources: [{ number: 1, url: from.url, title: from.title }] };
}

function quickAnswer(query, shortcut, documents) {
  if (shortcut?.information?.description) return summary(shortcut.information.description, shortcut.information);
  const terms = words(query);
  if (!terms.length) return null;

  const ranked = documents.slice(0, 16).map((item, index) => {
    const titleHits = hits(terms, words(item.title));
    const documentHits = hits(terms, words([item.description, item.evidence, ...(item.passages || [])].join(' ')));
    return { item, titleHits, documentHits, rank: titleHits * 2 + documentHits - index / 12 };
  }).sort((a, b) => b.rank - a.rank);

  if (isPriceQuery(query)) {
    const estimate = estimatePrice(query, documents);
    if (estimate) return estimate;
    const sr = isSerbian(query);
    const relevant = ranked.find(({ item, titleHits, documentHits }) => item.description && (titleHits || documentHits))?.item;
    if (relevant) {
      return summary(sr ? 'U dostupnim izvodima nema uporedivih cena. Otvori izvor da proveriš pojedinačne ponude. [1]'
        : 'The available excerpts have no comparable prices. Open the source to check individual offers. [1]', relevant, 'Price information', true);
    }
    return null;
  }

  let best;
  for (const { item, titleHits, documentHits, rank } of ranked) {
    const candidates = new Set([item.description, ...(item.passages || []), item.evidence].filter(Boolean));
    for (const passage of candidates) {
      for (const { segment, index } of sentences.segment(passage)) {
        const line = concise(segment);
        if (line.length < 24 || /\?\s*$/u.test(segment) || !/\p{L}/u.test(line)) continue;
        const match = hits(terms, words(line));
        const score = rank + match * 2.6 - index / 1100 + (/[.!]$/u.test(line) ? 0.2 : 0);
        if ((!best || score > best.score) && (match || titleHits || documentHits)) {
          best = { score, line, item, useful: match >= Math.min(2, terms.length) || (match > 0 && titleHits > 0) };
        }
      }
    }
  }
  if (best) return summary(best.line + ' [1]', best.item, best.useful ? 'Quick answer' : 'From a search result');
  const lead = documents.find((item) => item.description && item.description.length >= 36);
  return lead ? summary(concise(lead.description) + ' [1]', lead, 'From a search result') : null;
}

function supportedAnswer(answer, evidence) {
  if (!answer?.text || !answer.sources?.length || !evidence.length) return false;
  const cited = new Set(answer.sources.map((source) => source.url));
  const eligible = evidence.filter((source) => cited.has(source.url));
  if (!eligible.length) return false;
  const statement = answer.text.replace(/\[\d+\]/gu, '');
  const supplied = eligible.map((source) => `${source.title} ${source.snippet}`).join(' ');
  const numbers = new Set(supplied.match(/\d+(?:[.,]\d+)*/gu) || []);
  if ((statement.match(/\d+(?:[.,]\d+)*/gu) || []).some((number) => !numbers.has(number))) return false;
  const terms = words(statement);
  return terms.length > 0 && hits(terms, words(supplied)) >= Math.max(1, Math.ceil(terms.length * 0.55));
}

module.exports = { quickAnswer, supportedAnswer, isGeneralQuestion, mayAnswerWithoutSources, relevantEvidence };
