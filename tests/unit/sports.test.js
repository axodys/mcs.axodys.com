const S = require('../../js/sports');

const league = key => S.LEAGUES.find(l => l.key === key);
const event = (id, state, home, away, detail, clock) => ({
  id, date: '2026-12-26T12:30Z',
  competitions: [{
    status: { displayClock: clock, type: { state, shortDetail: detail } },
    competitors: [
      { homeAway: 'home', score: home[1], team: { id: home[2], shortDisplayName: home[0] } },
      { homeAway: 'away', score: away[1], team: { id: away[2], shortDisplayName: away[0] } },
    ],
  }],
});
const reply = data => ({ ok: true, json: async () => data });

test('soccer lines show the minute and the last notable event', async () => {
  const fetchFn = jest.fn(async url => reply(url.includes('summary') ? { keyEvents: [
    { type: { text: 'Goal' }, clock: { displayValue: "4'" }, team: { displayName: 'Brentford' },
      participants: [{ athlete: { displayName: 'Dango Ouattara' } }] },
    { type: { text: 'Start Delay' } },
  ] } : { events: [event('1', 'in', ['Brentford', '1', '337'], ['Newcastle', '0', '361'], "6'", "6'")] }));
  await expect(S.fetchGameLines(league('epl'), '1', fetchFn)).resolves.toEqual([
    "*⚽ Brentford 1–0 Newcastle, 6'*",
    "*Latest: 4' Goal: Dango Ouattara (Brentford)*",
  ]);
});

test('the score still posts when the play lookup fails', async () => {
  const fetchFn = jest.fn(async url => {
    if (url.includes('summary')) throw new Error('offline');
    return reply({ events: [event('1', 'in', ['Knicks', '58', '18'], ['Spurs', '61', '24'], '8:12 - 3rd', '8:12')] });
  });
  await expect(S.fetchGameLines(league('nba'), '1', fetchFn))
    .resolves.toEqual(['*🏀 Spurs 61–58 Knicks, 8:12 - 3rd*']);
});

test('Gonzaga lists only Gonzaga games', async () => {
  const fetchFn = jest.fn(async () => reply({ events: [
    event('1', 'pre', ['Ohio State', '0', '194'], ['Kansas', '0', '2305'], '12/26'),
    event('2', 'pre', ['Gonzaga', '0', '2250'], ['Portland', '0', '2501'], '12/26'),
  ] }));
  const games = await S.fetchGames(league('zagsm'), fetchFn);
  expect(games.map(g => g.id)).toEqual(['2']);
});

test('addMatchLines replaces an earlier score and keeps weather on top', () => {
  const first = S.addMatchLines('*Clear, 30°F*  \nWhat a game', ['*⚽ A 0–0 B, 1\'*', '*Latest: x*']);
  expect(first).toBe("*Clear, 30°F*  \n*⚽ A 0–0 B, 1'*  \n*Latest: x*  \nWhat a game");
  expect(S.addMatchLines(first, ['*⚽ A 1–0 B, FT*']))
    .toBe('*Clear, 30°F*  \n*⚽ A 1–0 B, FT*  \nWhat a game');
});

test('addMatchTags keeps typed tags', () => {
  expect(S.addMatchTags(league('facup'), 'mood')).toBe('sports, soccer, fa cup, mood');
});
