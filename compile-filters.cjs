'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { FiltersEngine, Request } = require('./source/node_modules/@ghostery/adblocker');
const lists = ['easylist', 'easyprivacy'].map((name) => fs.readFileSync(path.join(__dirname, 'deps', name + '.txt'), 'utf8'));
const engine = FiltersEngine.parse(lists.join('\n'), { loadCosmeticFilters: false, loadExtendedSelectors: false });
const ad = Request.fromRawDetails({ type: 'image', url: 'http://ad.doubleclick.net/ad/banner.gif', sourceUrl: 'https://example.com/' });
if (!engine.match(ad).match) throw new Error('Expected a DoubleClick ad rule in the bundled lists');
const payload = engine.serialize();
fs.writeFileSync(path.join(__dirname, 'source', 'filters.bin'), payload);
console.log('Compiled EasyList + EasyPrivacy (' + payload.length + ' bytes).');
