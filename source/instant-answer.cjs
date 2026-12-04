'use strict';

const { fold } = require('./destinations.cjs');
const serbian = /[čćđšž\u0400-\u04ff]|\b(?:sta|zasto|kad|koliko|koji|koja|kako|cena|cene|kosta|objasni|pretvori|izracunaj|ko|gde)\b/iu;
const nasa = 'https://science.nasa.gov/';
const sky = 'https://spaceplace.nasa.gov/blue-sky/en/';
const solar = nasa + 'solar-system/solar-system-facts/';
const facts = [
  [/^(?:zasto je nebo plavo|zbog cega je nebo plavo|why (?:is the sky blue|does the sky look blue))$/u, sky,
    'Air scatters the short blue wavelengths of sunlight more strongly than red wavelengths. That scattered light makes the daytime sky look blue.',
    'Molekuli vazduha jače rasipaju plavu svetlost nego crvenu. Rasuta plava svetlost stiže do nas iz svih pravaca, pa nebo izgleda plavo.'],
  [/^(?:zasto (?:je more|su okeani) slan[oi]|why (?:is (?:the )?(?:ocean|sea) salty|are oceans salty))$/u,
    'https://www.usgs.gov/water-science-school/science/why-ocean-salty',
    'Rain and rivers dissolve minerals from rocks and carry them to the ocean. Dissolved salts accumulate there over time.',
    'Kiša i reke rastvaraju minerale iz stena i prenose ih u more. Rastvorene soli se vremenom nakupljaju.'],
  [/^(?:koliko planeta ima(?: u)? suncev(?:om|og)? sistem(?:u|a)?|how many planets (?:are in|does) (?:the )?solar system(?: have)?)$/u, solar,
    'There are eight planets in the Solar System. Pluto is classified as a dwarf planet.',
    'Sunčev sistem ima osam planeta. Pluton se svrstava u patuljaste planete.'],
  [/^(?:koja je najveca planeta(?: suncevog sistema)?|what is the (?:largest|biggest) planet(?: in the solar system)?)$/u, nasa + 'jupiter/',
    'Jupiter is the largest planet in our Solar System.', 'Jupiter je najveća planeta u Sunčevom sistemu.'],
  [/^(?:koja planeta je najbliza suncu|koja je planeta najbliza suncu|which planet is closest to the sun|what planet is closest to the sun)$/u,
    nasa + 'mercury/', 'Mercury is the closest planet to the Sun.', 'Merkur je planeta najbliža Suncu.'],
  [/^(?:koja je najtoplija planeta|what is the hottest planet(?: in the solar system)?)$/u, nasa + 'venus/',
    'Venus is the hottest planet. Its thick atmosphere traps heat.', 'Venera je najtoplija planeta. Gusta atmosfera zadržava toplotu.'],
  [/^(?:da li je sunce zvezda|sta je sunce|is the sun a star|is the sun a planet|what is the sun)$/u, nasa + 'sun/',
    'The Sun is a star made mostly of hydrogen and helium. It is the center of our Solar System.',
    'Sunce je zvezda, sastavljena uglavnom od vodonika i helijuma. Nalazi se u centru Sunčevog sistema.'],
  [/^(?:koliko je sunce udaljeno od zemlje|kolika je udaljenost (?:zemlje od sunca|sunca od zemlje)|how far is (?:the )?sun from (?:the )?earth)$/u,
    nasa + 'sun/facts/', 'Earth is about 150 million kilometers from the Sun on average.', 'Zemlja je od Sunca u proseku udaljena oko 150 miliona kilometara.'],
  [/^(?:koliko (?:svetlosti|svetlu) treba od sunca do zemlje|how long does (?:sunlight|light from the sun) take to reach earth)$/u,
    nasa + 'sun/facts/', 'Sunlight takes about 8 minutes and 20 seconds to reach Earth.', 'Svetlosti sa Sunca treba oko 8 minuta i 20 sekundi da stigne do Zemlje.'],
  [/^(?:sta je crna rupa|what is a black hole)$/u, nasa + 'universe/black-holes/',
    'A black hole is a region where gravity is so strong that once anything crosses its event horizon, even light cannot escape.',
    'Crna rupa je oblast u kojoj je gravitacija toliko jaka da, posle prelaska horizonta događaja, ni svetlost ne može da izađe.'],
  [/^(?:zasto se menjaju godisnja doba|zasto postoje godisnja doba|why (?:do we have seasons|do seasons change|are there seasons))$/u,
    'https://spaceplace.nasa.gov/seasons/en/', 'Earth’s tilted axis changes the angle of sunlight and the length of the day as Earth orbits the Sun.',
    'Kako Zemlja kruži oko Sunca, nagib njene ose menja ugao pod kojim Sunce greje površinu i dužinu dana. Zato se menjaju godišnja doba.'],
  [/^(?:zasto mesec sija|zasto mesec svetli|why (?:does the moon shine|is the moon bright))$/u, nasa + 'moon/facts/',
    'The Moon shines because its surface reflects sunlight.', 'Mesec sija jer njegova površina odbija Sunčevu svetlost.'],
  [/^(?:da li mesec ima svoju svetlost|does the moon produce its own light)$/u, nasa + 'moon/facts/',
    'The Moon reflects sunlight. It does not produce its own visible light.', 'Vidljiva svetlost Meseca je odbijena Sunčeva svetlost.'],
  [/^(?:sta je pomracenje sunca|sta je solarna eklipsa|what is a solar eclipse)$/u, nasa + 'eclipses/',
    'A solar eclipse occurs when the Moon passes between Earth and the Sun and blocks some or all of the Sun from view.',
    'Pomračenje Sunca nastaje kad Mesec prođe između Zemlje i Sunca i delimično ili potpuno zakloni Sunce.']
];

function expression(value) {
  const text = value.trim().toLowerCase().replace(/[?=]\s*$/u, '')
    .replace(/^(?:koliko\s+je|izračunaj|izracunaj|what\s+is|calculate)\s+/iu, '')
    .replace(/(\d)\s*(?:puta|times|x|×)\s*(?=[\d(])/gu, '$1*').replace(/[÷]/gu, '/').replace(/[−–]/gu, '-').trim();
  if (!text || text.length > 100 || !/^[\d+*/^().,\-\s]+$/u.test(text)) return null;
  const numbers = text.match(/\d+(?:[.,]\d+)?|[+*/^()\-]/gu) || [];
  if (!numbers.length || numbers.length > 52 || numbers.join('') !== text.replace(/\s+/gu, '')) return null;
  if (!/[+*/^()\-]/u.test(text)) return null;
  let at = 0;
  function atom() {
    const token = numbers[at++];
    if (token === '(') {
      const number = sum();
      if (numbers[at++] !== ')') throw new Error('parentheses');
      return number;
    }
    if (!token || !/^\d/u.test(token)) throw new Error('number');
    return Number(token.replace(',', '.'));
  }
  function power() {
    const base = atom();
    if (numbers[at] !== '^') return base;
    at++;
    const exponent = sign();
    return Math.abs(exponent) <= 100 ? base ** exponent : NaN;
  }
  function sign() {
    const next = numbers[at];
    if (next !== '-' && next !== '+') return power();
    at++;
    const value = sign();
    return next === '-' ? -value : value;
  }
  function product() {
    let value = sign();
    while (numbers[at] === '*' || numbers[at] === '/') {
      const op = numbers[at++];
      const operand = sign();
      value = op === '*' ? value * operand : value / operand;
    }
    return value;
  }
  function sum() {
    let value = product();
    while (numbers[at] === '+' || numbers[at] === '-') {
      const op = numbers[at++];
      const operand = product();
      value = op === '+' ? value + operand : value - operand;
    }
    return value;
  }
  try { const result = sum(); return at === numbers.length && Number.isFinite(result) ? result : null; }
  catch { return null; }
}

const units = new Map();
function defineUnit(kind, scale, label, names) { names.split(' ').forEach((name) => units.set(name, { kind, scale, label })); }
defineUnit('length', 1000, 'km', 'km kilometar kilometara kilometri kilometre kilometer kilometers kilometres');
defineUnit('length', 1, 'm', 'm metar metra metara metri meter meters metres');
defineUnit('length', 0.01, 'cm', 'cm centimetar centimetara centimeter centimeters centimetres');
defineUnit('length', 0.001, 'mm', 'mm milimetar milimetara millimeter millimeters');
defineUnit('length', 1609.344, 'mi', 'mi mile miles milja milje milju');
defineUnit('length', 0.3048, 'ft', 'ft foot feet stopa stope');
defineUnit('length', 0.0254, 'in', 'in inch inches inc inca');
defineUnit('weight', 1, 'kg', 'kg kilogram kilograma kilograms');
defineUnit('weight', 0.001, 'g', 'g gram grama grams');
defineUnit('weight', 0.45359237, 'lb', 'lb lbs pound pounds funta funte funti');
defineUnit('volume', 1, 'L', 'l liter litre liters litres litar litra litara');
defineUnit('volume', 0.001, 'mL', 'ml mililitar mililitara milliliter milliliters');
defineUnit('time', 1, 's', 's sec second seconds sekunda sekunde sekundi');
defineUnit('time', 60, 'min', 'min minute minutes minut minuta');
defineUnit('time', 3600, 'h', 'h hr hour hours sat sati sata cas casova');
defineUnit('time', 86400, 'd', 'd day days dan dana danu');

function conversion(value) {
  const normalized = value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
  const direct = normalized.match(/^(?:(?:koliko je|pretvori|convert|what is)\s+)?([+-]?\d+(?:[.,]\d+)?)\s*([a-z]+)\s+(?:u|in|to)\s+([a-z]+)[?\s]*$/u);
  const inverse = fold(value).match(/^(?:koliko|how many) ([a-z]+) (?:ima u|ima|are in|in) (?:(\d+) )?([a-z]+)$/u);
  if (!direct && !inverse) return null;
  const [number, from, to] = direct ? [Number(direct[1].replace(',', '.')), direct[2], direct[3]] : [Number(inverse[2] || 1), inverse[3], inverse[1]];
  const a = units.get(from);
  const b = units.get(to);
  if (!a || !b || a.kind !== b.kind || !Number.isFinite(number) || Math.abs(number) > 1e12) return null;
  return { number, from: a.label, result: number * a.scale / b.scale, to: b.label };
}

function localAnswer(query) {
  const sr = serbian.test(query);
  const normalized = fold(query);
  const unit = conversion(query);
  const format = (value) => new Intl.NumberFormat(sr ? 'sr-Latn-RS' : 'en-US', { maximumSignificantDigits: 12 }).format(value);
  if (unit) return { phase: 'quick', label: 'Unit conversion', text: `${format(unit.number)} ${unit.from} = ${format(unit.result)} ${unit.to}`, sources: [] };
  const calculation = expression(query);
  if (calculation !== null) return { phase: 'quick', label: 'Calculator', text: format(calculation), sources: [] };
  const fact = facts.find(([pattern]) => pattern.test(normalized));
  if (!fact) return null;
  const [, url, english, latin] = fact;
  return { phase: 'quick', label: 'Quick answer', text: (sr ? latin : english) + ' [1]',
    sources: [{ number: 1, url, title: new URL(url).hostname.endsWith('nasa.gov') ? 'NASA' : 'U.S. Geological Survey' }] };
}

module.exports = { localAnswer, isSerbian: (query) => serbian.test(query) };
