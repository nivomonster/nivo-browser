'use strict';

(() => {
  const cyrillic = {
    а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', ђ: 'dj', е: 'e', ж: 'z', з: 'z', и: 'i', ј: 'j', к: 'k', л: 'l', љ: 'lj', м: 'm',
    н: 'n', њ: 'nj', о: 'o', п: 'p', р: 'r', с: 's', т: 't', ћ: 'c', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'c', џ: 'dz', ш: 's'
  };
  const fold = (value) => typeof value === 'string' ? value.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '')
    .replace(/[а-яђјљњћџ]/gu, (letter) => cyrillic[letter] || letter).replace(/đ/gu, 'dj')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim() : '';
  const link = (title, url) => ({ title, url });
  const site = (title, url, mark, aliases = [], options = {}) => ({ title, url, mark, aliases, ...options });
  const sites = [
    site('YouTube Music', 'https://music.youtube.com/', '♪', ['yt music', 'youtube musica', 'youtube muzika', 'jutjub muzika', 'јутјуб музика', 'youtubemusic', 'music youtube'], {
      category: 'music', icon: 'youtube.ico',
      links: [link('Explore', 'https://music.youtube.com/explore'), link('Charts', 'https://charts.youtube.com/'),
        link('Moods & genres', 'https://music.youtube.com/moods_and_genres'), link('Library', 'https://music.youtube.com/library'),
        link('Help Center', 'https://support.google.com/youtubemusic/')],
      information: { title: 'YouTube Music Help', url: 'https://support.google.com/youtubemusic/',
        description: 'YouTube Music is a streaming service for songs, albums, playlists, music videos and podcasts.' }
    }),
    site('YouTube', 'https://www.youtube.com/', 'YT', ['you tube', 'jutjub', 'јутјуб'], {
      icon: 'youtube.ico', links: [link('YouTube Music', 'https://music.youtube.com/'), link('Subscriptions', 'https://www.youtube.com/feed/subscriptions'),
        link('YouTube Help', 'https://support.google.com/youtube/')],
      information: { title: 'About YouTube', url: 'https://about.youtube/',
        description: 'YouTube is a platform for watching and sharing videos, discovering channels and watching live streams.' }
    }),
    site('Spotify', 'https://open.spotify.com/', 'S', ['spotify web', 'spotify web player'], {
      category: 'music', links: [link('Search Spotify', 'https://open.spotify.com/search'), link('Spotify Charts', 'https://charts.spotify.com/'),
        link('Spotify Support', 'https://support.spotify.com/')],
      information: { title: 'About Spotify', url: 'https://support.spotify.com/article/what-is-spotify/',
        description: 'Spotify is a streaming service for music, podcasts and other audio. Its web player opens directly in the browser.' }
    }),
    site('SoundCloud', 'https://soundcloud.com/', 'SC', ['sound cloud'], { category: 'music', links: [link('Discover', 'https://soundcloud.com/discover'), link('Help Center', 'https://help.soundcloud.com/')] }),
    site('Apple Music', 'https://music.apple.com/', 'AM', ['applemusic', 'apple muzika'], { category: 'music' }),
    site('Deezer', 'https://www.deezer.com/', 'D', [], { category: 'music' }),
    site('Bandcamp', 'https://bandcamp.com/', 'BC', ['band camp'], { category: 'music' }),
    site('Gmail', 'https://mail.google.com/', 'M', ['google mail']),
    site('Google Maps', 'https://maps.google.com/', 'GM', ['maps', 'google mape', 'gugl mape']),
    site('Wikipedia', 'https://www.wikipedia.org/', 'W', ['wikipedija', 'vikipedija', 'википедија'], {
      links: [link('Wikipedia in Serbian', 'https://sr.wikipedia.org/'), link('Wikipedia in English', 'https://en.wikipedia.org/')]
    }),
    site('GitHub', 'https://github.com/', 'GH', ['git hub']),
    site('Steam', 'https://store.steampowered.com/', 'ST', ['steam store', 'steam games'], {
      links: [link('Steam Community', 'https://steamcommunity.com/'), link('Steam Support', 'https://help.steampowered.com/')]
    }),
    site('Reddit', 'https://www.reddit.com/', 'R'),
    site('Discord', 'https://discord.com/', 'DC', ['discord web']),
    site('Twitch', 'https://www.twitch.tv/', 'TW'),
    site('Instagram', 'https://www.instagram.com/', 'IG'),
    site('Netflix', 'https://www.netflix.com/', 'N')
  ];

  const names = sites.map((entry) => ({ entry, words: [entry.title, ...entry.aliases].map(fold) }));
  const exact = new Map(names.flatMap(({ entry, words }) => words.map((name) => [name, entry])));
  const musicSearch = /^(?:music|muzika|music streaming|music services|stream music|streaming music|music apps|online music|muzika online|slusanje muzike)$/u;

  function siteShortcut(value) { return exact.get(fold(value)) || null; }

  function popularSites(value, limit = 6) {
    const query = fold(value);
    if (query.length < 2 || query.length > 75) return [];
    const match = exact.get(query);
    if (match) return [match];
    const matches = names.filter(({ words }) => words.some((name) => name.startsWith(query)));
    if (matches.length) return matches.slice(0, limit).map(({ entry }) => entry);
    return musicSearch.test(query) ? sites.filter(({ category }) => category === 'music').slice(0, limit) : [];
  }

  const catalog = { fold, siteShortcut, popularSites };
  if (typeof module !== 'undefined' && module.exports) module.exports = catalog;
  else globalThis.nivoCatalog = catalog;
})();
