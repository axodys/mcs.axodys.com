// tests/unit/admin.test.js
'use strict';

const AdminModule = require('../../js/admin.js');
const {
  loadState,
  saveState,
  getGHConfig,
  saveGHConfig,
  clearGHToken,
  clearAllLocalData,
  getCloudinaryConfig,
  buildPost,
  applyPost,
  renderPostItem,
  renderPostsList,
  buildTimezoneOptions,
  buildDownloadHref,
  DEFAULT_CONFIG,
  TZ_LIST,
  LOCAL_DATA_KEYS,
} = AdminModule;

// ─── Minimal localStorage stub ────────────────────────────────────────────────
function makeStorage(initial = {}) {
  const store = { ...initial };
  return {
    getItem:    key       => store[key] ?? null,
    setItem:    (key, val) => { store[key] = String(val); },
    removeItem: key       => { delete store[key]; },
    _store:     store,
  };
}

// ─── Fixtures ─────────────────────────────────────────────────────────────────
const POST_1 = {
  id: 1,
  date: '2026-03-02T12:00:00.000Z',
  body: 'Hello world',
  tags: ['life', 'meta'],
  emojis: ['😊'],
  image: null,
  imageCaption: null,
};

const POST_2 = {
  id: 2,
  date: '2026-01-15T12:00:00.000Z',
  body: 'Earlier post',
  tags: ['books'],
  emojis: [],
  image: 'https://res.cloudinary.com/demo/image/upload/sample.jpg',
  imageCaption: 'A sample image',
};

const BASE_CONFIG = {
  ...DEFAULT_CONFIG,
  timezone: 'UTC',
  cloudinary: { cloudName: 'mycloud', uploadPreset: 'mypreset' },
};

// ─── loadState ────────────────────────────────────────────────────────────────
describe('loadState', () => {
  test('returns default posts and config when storage is empty', () => {
    const storage = makeStorage();
    const { posts, config } = loadState(storage);
    expect(posts).toEqual([]);
    expect(config.title).toBe('Journal');
  });

  test('parses stored posts', () => {
    const storage = makeStorage({
      journal_posts: JSON.stringify([POST_1]),
    });
    const { posts } = loadState(storage);
    expect(posts).toHaveLength(1);
    expect(posts[0].id).toBe(1);
  });

  test('merges stored config over defaults', () => {
    const storage = makeStorage({
      journal_config: JSON.stringify({ title: 'My Blog', timezone: 'America/Chicago' }),
    });
    const { config } = loadState(storage);
    expect(config.title).toBe('My Blog');
    expect(config.timezone).toBe('America/Chicago');
    // defaults still present for unset keys
    expect(config.author).toBe('');
  });

  test('keeps cloudinary settings out of config, with empty defaults of their own', () => {
    // cloudinary lives in its own localStorage keys so it is never committed
    const storage = makeStorage({
      journal_config: JSON.stringify({ title: 'Test' }),
    });
    const { config } = loadState(storage);
    expect(config).not.toHaveProperty('cloudinary');
    expect(getCloudinaryConfig(storage)).toEqual({ cloudName: '', uploadPreset: '' });
  });
});

// ─── saveState ────────────────────────────────────────────────────────────────
describe('saveState', () => {
  test('serialises posts to journal_posts key', () => {
    const storage = makeStorage();
    saveState([POST_1], BASE_CONFIG, storage);
    const stored = JSON.parse(storage.getItem('journal_posts'));
    expect(stored).toHaveLength(1);
    expect(stored[0].id).toBe(1);
  });

  test('serialises config to journal_config key', () => {
    const storage = makeStorage();
    saveState([], BASE_CONFIG, storage);
    const stored = JSON.parse(storage.getItem('journal_config'));
    expect(stored.timezone).toBe('UTC');
  });

  test('roundtrips: save then load returns same data', () => {
    const storage = makeStorage();
    saveState([POST_1, POST_2], BASE_CONFIG, storage);
    const { posts, config } = loadState(storage);
    expect(posts).toHaveLength(2);
    expect(config.timezone).toBe('UTC');
  });
});

// ─── getGHConfig / saveGHConfig ────────────────────────────────────────────────
describe('getGHConfig', () => {
  test('returns empty strings when nothing stored', () => {
    const storage = makeStorage();
    const gh = getGHConfig(storage);
    expect(gh.username).toBe('');
    expect(gh.repo).toBe('');
    expect(gh.token).toBe('');
  });

  test('returns branch "main" as default', () => {
    const storage = makeStorage();
    expect(getGHConfig(storage).branch).toBe('main');
  });

  test('returns stored values', () => {
    const storage = makeStorage({
      gh_username: 'axodys',
      gh_repo: 'microcosm',
      gh_branch: 'main',
      gh_token: 'ghp_secret',
    });
    const gh = getGHConfig(storage);
    expect(gh.username).toBe('axodys');
    expect(gh.token).toBe('ghp_secret');
  });
});

describe('saveGHConfig', () => {
  test('persists all four fields to storage', () => {
    const storage = makeStorage();
    saveGHConfig({ username: 'axodys', repo: 'microcosm', branch: 'main', token: 'ghp_x' }, storage);
    expect(storage.getItem('gh_username')).toBe('axodys');
    expect(storage.getItem('gh_token')).toBe('ghp_x');
  });

  test('roundtrips via getGHConfig', () => {
    const storage = makeStorage();
    const cfg = { username: 'axodys', repo: 'microcosm', branch: 'develop', token: 'ghp_y' };
    saveGHConfig(cfg, storage);
    expect(getGHConfig(storage)).toEqual(cfg);
  });
});

// ─── clearGHToken ─────────────────────────────────────────────────────────────
describe('clearGHToken', () => {
  test('removes gh_token from storage', () => {
    const storage = makeStorage({ gh_token: 'ghp_secret' });
    clearGHToken(storage);
    expect(storage.getItem('gh_token')).toBeNull();
  });

  test('leaves other GH fields intact', () => {
    const storage = makeStorage({ gh_username: 'axodys', gh_token: 'ghp_secret' });
    clearGHToken(storage);
    expect(storage.getItem('gh_username')).toBe('axodys');
  });
});

// ─── clearAllLocalData ────────────────────────────────────────────────────────
describe('clearAllLocalData', () => {
  test('removes all known local data keys', () => {
    const initial = {};
    LOCAL_DATA_KEYS.forEach(k => { initial[k] = 'some-value'; });
    const storage = makeStorage(initial);
    clearAllLocalData(storage);
    LOCAL_DATA_KEYS.forEach(k => {
      expect(storage.getItem(k)).toBeNull();
    });
  });
});

// ─── buildPost ────────────────────────────────────────────────────────────────
describe('buildPost', () => {
  test('lowercases tags', () => {
    const fields = { body: 'x', tagsRaw: 'macOS, iOS, Life', caption: '', emoji1: '', emoji2: '', imageUrl: null, editingId: null, datetimeLocal: null };
    expect(AdminModule.buildPost(fields, [], {}).tags).toEqual(['macos', 'ios', 'life']);
  });

  test('builds a new post with an auto-incremented id', () => {
    const fields = {
      body: 'New post',
      tagsRaw: 'life, ideas',
      caption: '',
      emoji1: '😊',
      emoji2: '',
      imageUrl: null,
      editingId: null,
      datetimeLocal: null,
    };
    const post = buildPost(fields, [POST_1, POST_2], BASE_CONFIG);
    expect(post.id).toBe(3); // max(1,2) + 1
    expect(post.body).toBe('New post');
  });

  test('parses comma-separated tags, trimming whitespace', () => {
    const fields = { body: 'x', tagsRaw: ' life ,  ideas ', caption: '', emoji1: '', emoji2: '', imageUrl: null, editingId: null, datetimeLocal: null };
    const post = buildPost(fields, [], BASE_CONFIG);
    expect(post.tags).toEqual(['life', 'ideas']);
  });

  test('filters empty tag strings', () => {
    const fields = { body: 'x', tagsRaw: '', caption: '', emoji1: '', emoji2: '', imageUrl: null, editingId: null, datetimeLocal: null };
    const post = buildPost(fields, [], BASE_CONFIG);
    expect(post.tags).toEqual([]);
  });

  test('collects non-empty emojis', () => {
    const fields = { body: 'x', tagsRaw: '', caption: '', emoji1: '😊', emoji2: '🎶', imageUrl: null, editingId: null, datetimeLocal: null };
    const post = buildPost(fields, [], BASE_CONFIG);
    expect(post.emojis).toEqual(['😊', '🎶']);
  });

  test('filters out empty emoji slots', () => {
    const fields = { body: 'x', tagsRaw: '', caption: '', emoji1: '😊', emoji2: '', imageUrl: null, editingId: null, datetimeLocal: null };
    const post = buildPost(fields, [], BASE_CONFIG);
    expect(post.emojis).toEqual(['😊']);
  });

  test('stores imageUrl on the post', () => {
    const fields = { body: 'x', tagsRaw: '', caption: 'nice shot', emoji1: '', emoji2: '', imageUrl: 'https://cdn.example.com/photo.jpg', editingId: null, datetimeLocal: null };
    const post = buildPost(fields, [], BASE_CONFIG);
    expect(post.image).toBe('https://cdn.example.com/photo.jpg');
    expect(post.imageCaption).toBe('nice shot');
  });

  test('sets imageCaption to null when caption is empty', () => {
    const fields = { body: 'x', tagsRaw: '', caption: '', emoji1: '', emoji2: '', imageUrl: null, editingId: null, datetimeLocal: null };
    const post = buildPost(fields, [], BASE_CONFIG);
    expect(post.imageCaption).toBeNull();
  });

  test('preserves editingId as the post id when editing', () => {
    const fields = { body: 'updated', tagsRaw: '', caption: '', emoji1: '', emoji2: '', imageUrl: null, editingId: 1, datetimeLocal: null };
    const post = buildPost(fields, [POST_1], BASE_CONFIG);
    expect(post.id).toBe(1);
  });

  test('new post date is a valid ISO string close to now', () => {
    const before = Date.now();
    const fields = { body: 'x', tagsRaw: '', caption: '', emoji1: '', emoji2: '', imageUrl: null, editingId: null, datetimeLocal: null };
    const post = buildPost(fields, [], BASE_CONFIG);
    const after = Date.now();
    const postTime = new Date(post.date).getTime();
    expect(postTime).toBeGreaterThanOrEqual(before);
    expect(postTime).toBeLessThanOrEqual(after);
  });

  test('when editing with a datetimeLocal, converts it using config timezone', () => {
    // UTC noon entered as "2026-03-02T12:00" in UTC tz
    const fields = { body: 'edit', tagsRaw: '', caption: '', emoji1: '', emoji2: '', imageUrl: null, editingId: 1, datetimeLocal: '2026-03-02T12:00' };
    const post = buildPost(fields, [POST_1], BASE_CONFIG);
    expect(post.date).toBe('2026-03-02T12:00:00.000Z');
  });
});

// ─── applyPost ────────────────────────────────────────────────────────────────
describe('applyPost', () => {
  test('prepends a new post to the array', () => {
    const newPost = { id: 3, date: '2026-04-01T12:00:00.000Z', body: 'newest', tags: [], emojis: [], image: null, imageCaption: null };
    const result = applyPost(newPost, [POST_1, POST_2]);
    expect(result[0].id).toBe(3);
    expect(result).toHaveLength(3);
  });

  test('does not mutate the original array', () => {
    const posts = [POST_1];
    const newPost = { id: 99, body: 'x', tags: [], emojis: [], image: null, imageCaption: null };
    applyPost(newPost, posts);
    expect(posts).toHaveLength(1);
  });

  test('replaces an existing post by id when editing', () => {
    const updated = { ...POST_1, body: 'edited body' };
    const result = applyPost(updated, [POST_1, POST_2]);
    expect(result).toHaveLength(2);
    expect(result.find(p => p.id === 1).body).toBe('edited body');
  });

  test('preserves order of other posts when editing', () => {
    const updated = { ...POST_1, body: 'changed' };
    const result = applyPost(updated, [POST_1, POST_2]);
    expect(result[0].id).toBe(1);
    expect(result[1].id).toBe(2);
  });
});

// ─── renderPostItem ───────────────────────────────────────────────────────────
describe('renderPostItem', () => {
  test('includes the formatted date', () => {
    const html = renderPostItem(POST_1, BASE_CONFIG);
    expect(html).toContain('Mar');
  });

  test('includes the post body preview', () => {
    const html = renderPostItem(POST_1, BASE_CONFIG);
    expect(html).toContain('Hello world');
  });

  test('renders tag badges', () => {
    const html = renderPostItem(POST_1, BASE_CONFIG);
    expect(html).toContain('life');
    expect(html).toContain('meta');
  });

  test('renders camera emoji when post has an image', () => {
    const html = renderPostItem(POST_2, BASE_CONFIG);
    expect(html).toContain('📷');
  });

  test('does not render camera emoji when no image', () => {
    const html = renderPostItem(POST_1, BASE_CONFIG);
    expect(html).not.toContain('📷');
  });

  test('includes edit and delete buttons with the post id', () => {
    const html = renderPostItem(POST_1, BASE_CONFIG);
    expect(html).toContain('editPost(1)');
    expect(html).toContain('deletePost(1)');
  });

  test('renders emojis inline with date when present', () => {
    const html = renderPostItem(POST_1, BASE_CONFIG);
    expect(html).toContain('😊');
  });
});

// ─── renderPostsList ─────────────────────────────────────────────────────────
describe('renderPostsList', () => {
  test('returns the empty-state message for no posts', () => {
    const html = renderPostsList([], BASE_CONFIG);
    expect(html).toContain('no posts yet');
  });

  test('returns HTML for each post', () => {
    const html = renderPostsList([POST_1, POST_2], BASE_CONFIG);
    expect(html).toContain('Hello world');
    expect(html).toContain('Earlier post');
  });

  test('returns a string', () => {
    expect(typeof renderPostsList([POST_1], BASE_CONFIG)).toBe('string');
  });
});

// ─── buildTimezoneOptions ─────────────────────────────────────────────────────
describe('buildTimezoneOptions', () => {
  test('returns an array of option objects', () => {
    const opts = buildTimezoneOptions('UTC', 'UTC');
    expect(Array.isArray(opts)).toBe(true);
    expect(opts.length).toBeGreaterThan(0);
  });

  test('each option has value, label, and selected fields', () => {
    const opts = buildTimezoneOptions('UTC', 'UTC');
    expect(opts[0]).toHaveProperty('value');
    expect(opts[0]).toHaveProperty('label');
    expect(opts[0]).toHaveProperty('selected');
  });

  test('marks the configTz option as selected', () => {
    const opts = buildTimezoneOptions('UTC', 'America/New_York');
    const selected = opts.filter(o => o.selected);
    expect(selected).toHaveLength(1);
    expect(selected[0].value).toBe('America/New_York');
  });

  test('prepends an unlisted currentTz to the list', () => {
    const exotic = 'Pacific/Chatham';
    const opts = buildTimezoneOptions(exotic, exotic);
    expect(opts[0].value).toBe(exotic);
  });

  test('does not duplicate a currentTz that is already in TZ_LIST', () => {
    const tz = 'America/New_York'; // already in TZ_LIST
    const opts = buildTimezoneOptions(tz, tz);
    const count = opts.filter(o => o.value === tz).length;
    expect(count).toBe(1);
  });

  test('labels replace underscores with spaces', () => {
    const opts = buildTimezoneOptions('UTC', 'America/New_York');
    const nyc = opts.find(o => o.value === 'America/New_York');
    expect(nyc.label).toBe('America/New York');
  });
});

// ─── Pending changes ──────────────────────────────────────────────────────────
describe('pending queue', () => {
  const { loadPending, savePending, queueUpsert, queueDelete, rebase, settlePending } = AdminModule;
  const NEW = { ...POST_1, id: 3, date: '2026-04-01T12:00:00.000Z', body: 'newest' };

  test('survives a round trip through storage', () => {
    const storage = makeStorage();
    expect(loadPending(storage)).toEqual({});
    savePending(queueDelete({}, 1), storage);
    expect(loadPending(storage)).toEqual({ 1: { type: 'delete' } });
  });

  test('reapplies edits and deletions over remote posts', () => {
    let pending = queueUpsert({}, { ...POST_1, tags: ['new'] }, false);
    pending = queueDelete(pending, 2);
    const { posts } = rebase([POST_1, POST_2], pending);
    expect(posts).toHaveLength(1);
    expect(posts[0].tags).toEqual(['new']);
  });

  test('repeated edits to one post count as one change', () => {
    let pending = queueUpsert({}, { ...POST_1, tags: ['a'] }, false);
    pending = queueUpsert(pending, { ...POST_1, tags: ['b'] }, false);
    expect(Object.keys(pending)).toHaveLength(1);
  });

  test('deleting an unpublished post just removes it from the queue', () => {
    let pending = queueUpsert({}, NEW, true);
    pending = queueUpsert(pending, { ...NEW, body: 'edited' }, false);
    expect(queueDelete(pending, 3)).toEqual({});
  });

  test('gives a new post a free id when another device took its id', () => {
    const other = { ...POST_2, id: 3 };
    const { posts, idMap } = rebase([other, POST_1], queueUpsert({}, NEW, true));
    expect(idMap).toEqual({ 3: 4 });
    expect(posts.map(p => p.id)).toEqual([4, 3, 1]);
  });

  test('does not duplicate a new post that already reached GitHub', () => {
    const { posts } = rebase([NEW, POST_1], queueUpsert({}, NEW, true));
    expect(posts).toHaveLength(2);
  });

  test('settling keeps only what was queued during the publish', () => {
    const sent = queueUpsert({}, { ...POST_1, tags: ['a'] }, false);
    const current = queueDelete(sent, 2);
    expect(settlePending(current, sent, {})).toEqual({ 2: { type: 'delete' } });
  });

  test('settling deletes a new post removed while it was being published', () => {
    const sent = queueUpsert({}, NEW, true);
    expect(settlePending({}, sent, {})).toEqual({ 3: { type: 'delete' } });
  });
});

// ─── publishPending ───────────────────────────────────────────────────────────
describe('publishPending', () => {
  const GH = { username: 'u', repo: 'r', branch: 'main', token: 't' };
  const file = (posts, sha) => ({
    ok: true,
    json: async () => ({ sha, content: Buffer.from(JSON.stringify({ posts })).toString('base64') }),
  });
  const fail = status => ({ ok: false, status, json: async () => ({ message: `failed ${status}` }) });
  const written = call => JSON.parse(Buffer.from(JSON.parse(call[1].body).content, 'base64').toString()).posts;
  const pending = AdminModule.queueDelete({}, 2);

  test('commits the changes against the sha it read, bypassing the cache', async () => {
    const fetchFn = jest.fn()
      .mockResolvedValueOnce(file([POST_1, POST_2], 'abc'))
      .mockResolvedValueOnce({ ok: true });
    await AdminModule.publishPending(GH, pending, [], fetchFn);
    expect(fetchFn.mock.calls[0][1].cache).toBe('no-store');
    expect(JSON.parse(fetchFn.mock.calls[1][1].body).sha).toBe('abc');
    expect(written(fetchFn.mock.calls[1]).map(p => p.id)).toEqual([1]);
  });

  test('re-reads and retries after a conflict', async () => {
    const fetchFn = jest.fn()
      .mockResolvedValueOnce(file([POST_1, POST_2], 'old'))
      .mockResolvedValueOnce(fail(409))
      .mockResolvedValueOnce(file([POST_1, POST_2], 'new'))
      .mockResolvedValueOnce({ ok: true });
    await AdminModule.publishPending(GH, pending, [], fetchFn);
    expect(JSON.parse(fetchFn.mock.calls[3][1].body).sha).toBe('new');
  });

  test('writes nothing when GitHub cannot be read', async () => {
    const fetchFn = jest.fn().mockResolvedValueOnce(fail(500));
    await expect(AdminModule.publishPending(GH, pending, [POST_1], fetchFn)).rejects.toThrow('500');
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});

// ─── Weather ──────────────────────────────────────────────────────────────────
describe('weather', () => {
  const { fetchWeather, weatherEmoji, formatWeatherLine, addWeatherLine, addWeatherTags } = AdminModule;

  test('fetchWeather sends a rounded location and returns current conditions', async () => {
    const fetchFn = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ current: { temperature_2m: 17.6, weather_code: 73, is_day: 1 } }),
    });
    await expect(fetchWeather(47.658812, -117.426047, 'F', fetchFn))
      .resolves.toMatchObject({ temperature: 17.6, code: 73, isDay: true, unit: 'F', aqi: null });
    expect(fetchFn.mock.calls[0][0]).toContain('latitude=47.66&longitude=-117.43');
  });

  test('fetchWeather throws on a failed request', async () => {
    const fetchFn = jest.fn().mockResolvedValue({ ok: false, status: 503 });
    await expect(fetchWeather(0, 0, 'F', fetchFn)).rejects.toThrow('503');
  });

  test('formatWeatherLine builds an italic markdown line', () => {
    expect(formatWeatherLine({ code: 73, temperature: 17.6, isDay: true })).toBe('*Snow, 18°F*');
    expect(formatWeatherLine({ code: 42, temperature: -3.2, isDay: true })).toBe('*Current conditions, -3°F*');
  });

  test('fetchWeather and formatWeatherLine support Celsius', async () => {
    const fetchFn = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ current: { temperature_2m: -8.2, weather_code: 73, is_day: 1 } }),
    });
    const weather = await fetchWeather(0, 0, 'C', fetchFn);
    expect(fetchFn.mock.calls[0][0]).toContain('temperature_unit=celsius');
    expect(formatWeatherLine(weather, 'Oslo')).toBe('*Oslo: Snow, -8°C*');
    expect(addWeatherLine('*Oslo: Snow, -8°C*  \nHello', '*Clear, 1°C*')).toBe('*Clear, 1°C*  \nHello');
  });

  test('fetchPlaceName returns the town from a rounded location', async () => {
    const fetchFn = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ address: { town: 'Cheney' } }) });
    await expect(AdminModule.fetchPlaceName(47.487412, -117.575762, fetchFn)).resolves.toBe('Cheney');
    expect(fetchFn.mock.calls[0][0]).toContain('lat=47.49&lon=-117.58');
  });

  test('fetchPlaceName prefers the US postal town', async () => {
    const osm = { address: { county: 'Spokane County', postcode: '99021', country_code: 'us' } };
    const fetchFn = jest.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => osm })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ places: [{ 'place name': 'Mead', 'state abbreviation': 'WA' }] }) });
    await expect(AdminModule.fetchPlaceName(47.8, -117.28, fetchFn)).resolves.toBe('Mead, WA');
    expect(fetchFn.mock.calls[1][0]).toBe('https://api.zippopotam.us/us/99021');
  });

  test('fetchPlaceName falls back to OpenStreetMap when the ZIP lookup fails', async () => {
    const osm = { address: { village: 'Mead', postcode: '99021', country_code: 'us', 'ISO3166-2-lvl4': 'US-WA' } };
    const fetchFn = jest.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => osm })
      .mockRejectedValueOnce(new Error('offline'));
    await expect(AdminModule.fetchPlaceName(47.77, -117.35, fetchFn)).resolves.toBe('Mead, WA');
  });

  test('fetchPlaceName returns an empty string when the lookup fails', async () => {
    await expect(AdminModule.fetchPlaceName(0, 0, jest.fn().mockRejectedValue(new Error('offline')))).resolves.toBe('');
    await expect(AdminModule.fetchPlaceName(0, 0, jest.fn().mockResolvedValue({ ok: false }))).resolves.toBe('');
  });

  test('fetchWeather includes air quality, and works without it', async () => {
    const reply = current => ({ ok: true, json: async () => ({ current }) });
    const fetchFn = jest.fn(async url => reply(url.includes('air-quality')
      ? { us_aqi: 120 } : { temperature_2m: 80, apparent_temperature: 79, wind_speed_10m: 3 }));
    await expect(fetchWeather(0, 0, 'F', fetchFn)).resolves.toMatchObject({ aqi: 120, feelsLike: 79, wind: 3 });

    const offline = jest.fn(async url => {
      if (url.includes('air-quality')) throw new Error('offline');
      return reply({ temperature_2m: 80 });
    });
    await expect(fetchWeather(0, 0, 'F', offline)).resolves.toMatchObject({ temperature: 80, aqi: null });
  });

  test('formatWeatherLine adds readings only when notable', () => {
    const base = { code: 0, temperature: 30, isDay: true, unit: 'F' };
    expect(formatWeatherLine({ ...base, feelsLike: 26, wind: 14, aqi: 50 })).toBe('*Clear, 30°F*');
    expect(formatWeatherLine({ ...base, feelsLike: 25, wind: 15, aqi: 51 }))
      .toBe('*Clear, 30°F (feels like 25°F), wind 15 mph, AQI 51*');
    expect(formatWeatherLine({ ...base, temperature: -5, unit: 'C', feelsLike: -8, wind: 24 }))
      .toBe('*Clear, -5°C (feels like -8°C), wind 24 km/h*');
  });

  test('addWeatherLine replaces a line with extra readings, but not other temperature remarks', () => {
    const old = '*Mead, WA: Snow, 30°F (feels like 24°F), wind 18 mph, AQI 62*  \nHello';
    expect(addWeatherLine(old, '*Clear, 1°F*')).toBe('*Clear, 1°F*  \nHello');
    expect(addWeatherLine('*It hit 90°F yesterday*', '*Clear, 1°F*')).toBe('*Clear, 1°F*  \n*It hit 90°F yesterday*');
  });

  test('weatherEmoji matches the conditions', () => {
    expect(weatherEmoji({ code: 73, isDay: true })).toBe('🌨️');
    expect(weatherEmoji({ code: 0, isDay: false })).toBe('🌙');
    expect(weatherEmoji({ code: 42, isDay: true })).toBe('🌡️');
  });

  test('addWeatherLine puts the line above the existing text with a line break', () => {
    expect(addWeatherLine('Hello', '*Clear, 70°F*')).toBe('*Clear, 70°F*  \nHello');
    expect(addWeatherLine('', '*Clear, 70°F*')).toBe('*Clear, 70°F*  \n');
  });

  test('addWeatherLine replaces an earlier weather line', () => {
    expect(addWeatherLine('*Overcast, -2°F*  \nHello', '*Clear, 1°F*')).toBe('*Clear, 1°F*  \nHello');
  });

  test('addWeatherLine leaves other italic openings alone', () => {
    expect(addWeatherLine('*Wow!*\nHello', '*Clear, 70°F*')).toBe('*Clear, 70°F*  \n*Wow!*\nHello');
  });

  test('addWeatherTags adds weather and mood without dropping or repeating tags', () => {
    expect(addWeatherTags('')).toBe('weather, mood');
    expect(addWeatherTags('spokane, weather')).toBe('weather, mood, spokane');
  });
});
