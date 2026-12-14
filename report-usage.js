#!/usr/bin/env node
// report-usage.js — rank tag and emoji usage in posts.json by popularity
//
// Usage: node report-usage.js [--input <path>] [--output <path>] [--top <n>]
//
// Prints a Markdown report to stdout, or writes it to --output.
// "Emoji 1" and "emoji 2" are the first and second entries of a post's
// emojis array. A post with only one emoji counts it as emoji 1.

'use strict';

const fs   = require('fs');
const path = require('path');

// ─── CLI args ─────────────────────────────────────────────────────────────────
const args = process.argv.slice(2);
if (args.includes('--help')) {
  console.log([
    'Usage: node report-usage.js [options]',
    '',
    'Options:',
    '  --input <path>   Source posts.json (default: posts.json)',
    '  --output <path>  Write the report to a file instead of stdout',
    '  --top <n>        Show only the first n rows of each ranking',
  ].join('\n'));
  process.exit(0);
}

function fail(message) {
  console.error(`Error: ${message}`);
  process.exit(1);
}

function flagValue(flag) {
  const i = args.indexOf(flag);
  if (i === -1) return null;
  if (!args[i + 1] || args[i + 1].startsWith('--')) fail(`${flag} needs a value`);
  return args[i + 1];
}

const inputFile  = flagValue('--input') || path.join(__dirname, 'posts.json');
const outputFile = flagValue('--output');
const topArg     = flagValue('--top');
const top        = topArg ? Number(topArg) : Infinity;

if (topArg && (!Number.isInteger(top) || top < 1)) fail('--top must be a positive integer');
if (!fs.existsSync(inputFile)) fail(`file not found — ${inputFile}`);

const posts = JSON.parse(fs.readFileSync(inputFile, 'utf8')).posts || [];

// ─── Counting ─────────────────────────────────────────────────────────────────
// Entries are grouped by a normalised key and shown in their most common spelling.
function createCounter(normalise) {
  const entries = new Map();
  return {
    add(value, column) {
      const key = normalise(value);
      if (!entries.has(key)) entries.set(key, { total: 0, columns: [0, 0], spellings: new Map() });
      const entry = entries.get(key);
      entry.total++;
      if (column !== undefined) entry.columns[column]++;
      entry.spellings.set(value, (entry.spellings.get(value) || 0) + 1);
    },
    ranked() {
      return [...entries.values()]
        .map(e => ({ ...e, name: [...e.spellings].sort((a, b) => b[1] - a[1])[0][0] }))
        .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
    },
  };
}

const tags   = createCounter(t => t.trim().toLowerCase());
// The same emoji can be stored with or without the U+FE0F variation selector.
const emojis = createCounter(e => e.replace(/️/g, ''));

for (const post of posts) {
  // A tag repeated within one post counts once.
  const seen = new Map((post.tags || []).map(t => [t.trim().toLowerCase(), t.trim()]));
  seen.forEach(tag => tag && tags.add(tag));
  (post.emojis || []).slice(0, 2).forEach((emoji, slot) => emoji && emojis.add(emoji, slot));
}

// ─── Report ───────────────────────────────────────────────────────────────────
const percent = (count, whole) => (whole ? (100 * count / whole).toFixed(1) : '0.0') + '%';

// Tied totals share a rank (1, 2, 2, 4).
function table(headers, rows, cells) {
  let rank = 0;
  const lines = rows.slice(0, top).map((row, i) => {
    if (i === 0 || row.total !== rows[i - 1].total) rank = i + 1;
    return `| ${[rank, ...cells(row)].join(' | ')} |`;
  });
  return [
    `| ${headers.join(' | ')} |`,
    `|${headers.map(() => '---').join('|')}|`,
    ...lines,
  ].join('\n');
}

const tagRows   = tags.ranked();
const emojiRows = emojis.ranked();
const sum       = rows => rows.reduce((n, r) => n + r.total, 0);
const tagUses   = sum(tagRows);
const emojiUses = sum(emojiRows);
const slotUses  = slot => emojiRows.reduce((n, r) => n + r.columns[slot], 0);
const without   = field => posts.filter(p => !(p[field] || []).length).length;
const dates     = posts.map(p => p.date).sort();
const day       = iso => (iso || '').slice(0, 10);

const report = [
  '# Tag and emoji usage',
  '',
  `${posts.length} posts, ${day(dates[0])} to ${day(dates[dates.length - 1])} (UTC)`,
  '',
  '## Tags',
  '',
  `${tagUses} uses of ${tagRows.length} distinct tags. Posts with no tags: ${without('tags')}.`,
  '',
  table(['Rank', 'Tag', 'Posts', '% of posts'], tagRows,
    r => [r.name, r.total, percent(r.total, posts.length)]),
  '',
  '## Emoji',
  '',
  `${emojiUses} uses of ${emojiRows.length} distinct emoji ` +
    `(${slotUses(0)} as emoji 1, ${slotUses(1)} as emoji 2). Posts with no emoji: ${without('emojis')}.`,
  '',
  table(['Rank', 'Emoji', 'Total', 'As emoji 1', 'As emoji 2', '% of uses'], emojiRows,
    r => [r.name, r.total, r.columns[0], r.columns[1], percent(r.total, emojiUses)]),
  '',
].join('\n');

if (outputFile) {
  fs.writeFileSync(outputFile, report);
  console.log(`Wrote ${outputFile}`);
} else {
  process.stdout.write(report);
}
