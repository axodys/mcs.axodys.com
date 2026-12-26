// ─── js/sports.js ────────────────────────────────────────────────────────────
// Live game lookups for the editor, from ESPN's public but undocumented JSON
// endpoints. No key needed, but ESPN can change them without notice.

(function (exports) {
  const BASE = 'https://site.api.espn.com/apis/site/v2/sports';
  const GONZAGA_ID = '2250';

  // groups=50 is all of Division I; without it only featured games are listed
  const LEAGUES = [
    { key: 'epl', label: 'Premier League', path: 'soccer/eng.1', emoji: '⚽', tags: ['soccer', 'premier league'] },
    { key: 'facup', label: 'FA Cup', path: 'soccer/eng.fa', emoji: '⚽', tags: ['soccer', 'fa cup'] },
    { key: 'nba', label: 'NBA', path: 'basketball/nba', emoji: '🏀', tags: ['basketball', 'nba'] },
    { key: 'zagsm', label: 'Gonzaga Men', path: 'basketball/mens-college-basketball', emoji: '🏀', tags: ['basketball', 'gonzaga'], team: GONZAGA_ID, query: '?groups=50&limit=400' },
    { key: 'zagsw', label: 'Gonzaga Women', path: 'basketball/womens-college-basketball', emoji: '🏀', tags: ['basketball', 'gonzaga'], team: GONZAGA_ID, query: '?groups=50&limit=400' },
  ];

  const clean = s => String(s || '').replace(/[*\n]/g, '').trim();

  async function getJson(url, fetchFn) {
    const res = await (fetchFn || fetch)(url, { cache: 'no-store' });
    if (!res.ok) throw new Error(`score service error ${res.status}`);
    return res.json();
  }

  function parseGame(event) {
    const comp = event.competitions[0];
    const status = comp.status || event.status;
    const side = which => {
      const c = comp.competitors.find(x => x.homeAway === which);
      return { name: clean(c.team.shortDisplayName || c.team.displayName), id: String(c.team.id), score: c.score };
    };
    return {
      id: event.id,
      date: event.date,
      state: status.type.state, // 'pre', 'in' or 'post'
      detail: status.type.shortDetail,
      clock: status.displayClock,
      home: side('home'),
      away: side('away'),
    };
  }

  // Live games first, then finished, then upcoming
  async function fetchGames(league, fetchFn) {
    const data = await getJson(`${BASE}/${league.path}/scoreboard${league.query || ''}`, fetchFn);
    const order = { in: 0, post: 1, pre: 2 };
    return (data.events || [])
      .map(parseGame)
      .filter(g => !league.team || g.home.id === league.team || g.away.id === league.team)
      .sort((a, b) => order[a.state] - order[b.state] || new Date(a.date) - new Date(b.date));
  }

  // Soccer is listed home first, basketball away first
  function formatScore(league, game) {
    const soccer = league.path.startsWith('soccer/');
    const [first, second] = soccer ? [game.home, game.away] : [game.away, game.home];
    if (game.state === 'pre') {
      return `${first.name} ${soccer ? 'vs' : 'at'} ${second.name}, ${clean(game.detail)}`;
    }
    // During soccer play the minute says more than shortDetail does
    const when = soccer && game.state === 'in' && game.detail !== 'HT' ? game.clock : game.detail;
    return `${first.name} ${first.score}–${second.score} ${second.name}, ${clean(when)}`;
  }

  // Kickoff, delays and period markers are not worth posting
  const SOCCER_PLAYS = /goal|card|substitution|penalty|own goal|var/i;

  function soccerPlay(summary) {
    const event = [...(summary.keyEvents || [])].reverse()
      .find(e => e.type && SOCCER_PLAYS.test(e.type.text));
    if (!event) return '';
    const player = event.participants?.[0]?.athlete?.displayName;
    const team = event.team?.displayName;
    const what = player
      ? `${event.type.text}: ${player}${team ? ` (${team})` : ''}`
      : (event.shortText || event.type.text);
    return clean(`${event.clock?.displayValue || ''} ${what}`);
  }

  function basketballPlay(summary) {
    const play = [...(summary.plays || [])].reverse().find(p => p.text);
    return play ? clean(play.text) : '';
  }

  // '' when there is no play to show, or it can't be had; the score still posts
  async function fetchLatestPlay(league, game, fetchFn) {
    if (game.state !== 'in') return '';
    try {
      const summary = await getJson(`${BASE}/${league.path}/summary?event=${encodeURIComponent(game.id)}`, fetchFn);
      return league.path.startsWith('soccer/') ? soccerPlay(summary) : basketballPlay(summary);
    } catch (_) {
      return '';
    }
  }

  // Re-reads the scoreboard so the score is current when the game is tapped
  async function fetchGameLines(league, gameId, fetchFn) {
    const game = (await fetchGames(league, fetchFn)).find(g => g.id === gameId);
    if (!game) throw new Error('game is no longer listed');
    const play = await fetchLatestPlay(league, game, fetchFn);
    const lines = [`*${league.emoji} ${formatScore(league, game)}*`];
    if (play) lines.push(`*Latest: ${play}*`);
    return lines;
  }

  // Lines this module wrote
  const MATCH_BLOCK = /^\*(?:⚽|🏀) [^*\n]*\*[ \t]*(?:\n\*Latest: [^*\n]*\*[ \t]*)?(?:\n+|$)/m;
  const WEATHER_FIRST = /^\*[^*\n]*°[CF][^*\n]*\*[ \t]*(?:\n+|$)/;

  // Replace an earlier score, keeping a weather line at the very top
  function addMatchLines(body, lines) {
    const rest = (body || '').replace(MATCH_BLOCK, '');
    const weather = (WEATHER_FIRST.exec(rest) || [''])[0];
    const head = weather && !weather.endsWith('\n') ? `${weather}  \n` : weather;
    // Two trailing spaces make a markdown line break
    return `${head}${lines.join('  \n')}  \n${rest.slice(weather.length)}`;
  }

  function addMatchTags(league, raw) {
    const typed = (raw || '').toLowerCase().split(',').map(t => t.trim()).filter(Boolean);
    return [...new Set(['sports', ...league.tags, ...typed])].join(', ');
  }

  const publicAPI = {
    LEAGUES, parseGame, fetchGames, formatScore, fetchLatestPlay, fetchGameLines,
    addMatchLines, addMatchTags,
  };
  if (typeof window !== 'undefined') window.SportsModule = publicAPI;
  if (typeof module !== 'undefined' && module.exports) module.exports = publicAPI;
})(typeof exports !== 'undefined' ? exports : {});
