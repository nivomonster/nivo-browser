'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

function makeProfiles(directory) {
  const profile = path.join(directory, 'Test Chromium Profile');
  const firefox = path.join(directory, 'Test Firefox Profile');
  fs.mkdirSync(profile, { recursive: true });
  fs.mkdirSync(firefox, { recursive: true });
  const time = Date.now() - 86400000;
  fs.writeFileSync(path.join(profile, 'Bookmarks'), JSON.stringify({ roots: { bookmark_bar: {
    type: 'folder', name: 'Bookmarks bar', children: [{ type: 'folder', name: 'Projects', children: [
      { type: 'url', name: 'Project notes', url: 'https://bookmarks.example/item' },
      { type: 'url', name: 'Rejected local bookmark', url: 'file:///C:/test.txt' },
      { type: 'url', name: 'Duplicate', url: 'https://bookmarks.example/item' }
    ] }]
  } } }));
  let db = new DatabaseSync(path.join(profile, 'History'));
  try {
    db.exec('CREATE TABLE urls (url TEXT, title TEXT, hidden INTEGER, last_visit_time INTEGER)');
    const row = db.prepare('INSERT INTO urls VALUES (?, ?, ?, ?)');
    const timestamp = (BigInt(time) + 11644473600000n) * 1000n;
    row.run('https://history.example/open', 'Visited page', 0, timestamp);
    row.run('https://history.example/hidden', 'Hidden visit', 1, timestamp);
    row.run('file:///C:/test.txt', 'Local file', 0, timestamp);
  } finally { db.close(); }
  db = new DatabaseSync(path.join(firefox, 'places.sqlite'));
  try {
    db.exec(`CREATE TABLE moz_places (id INTEGER PRIMARY KEY, url TEXT, title TEXT, hidden INTEGER, last_visit_date INTEGER);
      CREATE TABLE moz_bookmarks (id INTEGER PRIMARY KEY, type INTEGER, fk INTEGER, parent INTEGER, title TEXT, dateAdded INTEGER);`);
    db.prepare('INSERT INTO moz_places VALUES (?,?,?,?,?)').run(1, 'https://moz.example/', 'Firefox visit', 0, BigInt(time + 1000) * 1000n);
    db.exec("INSERT INTO moz_bookmarks VALUES (1,2,NULL,0,'Research',1000); INSERT INTO moz_bookmarks VALUES (2,1,1,1,'Firefox bookmark',2000);");
  } finally { db.close(); }
  const profiles = [{ id: 'a'.repeat(64), browser: 'Brave', name: 'Work', format: 'chromium', bookmarks: true, history: true, path: profile },
    { id: 'b'.repeat(64), browser: 'Firefox', name: 'Personal', format: 'firefox', bookmarks: true, history: true, path: firefox }];
  return { profiles, time };
}

module.exports = { makeProfiles };
