// Runs the real bot and the real Fluxer library against a simulated server.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { CHANNEL, GUILD, startFakeFluxer } from './fake-fluxer.mjs';

const LETTERS = ['🇦', '🇧', '🇨', '🇩'];
const ANN = '500000000000000001';
const BOB = '500000000000000002';
const CAT = '500000000000000003';
const bank = new Map(Object.values(JSON.parse(readFileSync(`${import.meta.dirname}/../questions.json`, 'utf8')))
  .flat().map(([text, answer]) => [text, answer]));

/** Works out which button is right from what a player would see. */
function rightButton(embed) {
  const text = embed.description.match(/^\*\*(.+)\*\*/)[1];
  const index = embed.description.split('\n').filter((l) => LETTERS.some((e) => l.startsWith(`${e} `)))
    .findIndex((l) => l.slice(LETTERS[0].length + 1) === bank.get(text));
  assert.ok(index >= 0, `no right answer shown for "${text}"`);
  return index;
}

async function setup(t, { env = {}, ...options } = {}) {
  const server = await startFakeFluxer(options);
  const dataDir = mkdtempSync(join(tmpdir(), 'trivia-'));
  let output = '';
  const bot = spawn(process.execPath, [`${import.meta.dirname}/../bot.mjs`], {
    env: {
      PATH: process.env.PATH, FLUXER_URL: server.url, FLUXER_BOT_TOKEN: 'test-token', DATA_DIR: dataDir,
      START_SECONDS: '1', QUESTION_SECONDS: '5', BREAK_SECONDS: '1', ...env,
    },
  });
  for (const stream of [bot.stdout, bot.stderr]) stream.on('data', (d) => { output += d; });
  const exited = new Promise((resolve) => bot.on('exit', resolve));
  t.after(async () => { bot.kill('SIGKILL'); await exited; server.close(); if (process.env.SHOW) console.log(output); });
  for (let i = 0; !output.includes('Online as TriviaBot'); i++) {
    if (i > 200 || bot.exitCode !== null) throw new Error(`The bot did not start:\n${output}`);
    await new Promise((r) => setTimeout(r, 50));
  }
  return { server, bot, exited, dataDir, output: () => output };
}

const isQuestion = (n) => (e) => e.type === 'post' && e.embed?.title?.startsWith(`Question ${n} of`);
async function nextQuestion(server, n) {
  const asked = await server.wait(isQuestion(n));
  await server.wait((e) => e.type === 'button' && e.emoji === '🇩' && e.message.id === asked.message.id);
  return { ...asked, right: rightButton(asked.embed) };
}

test('a full 15-question game, with rate limits along the way', { timeout: 180_000 }, async (t) => {
  const { server, dataDir, output } = await setup(t, { limitEvery: 9 });
  server.say(ANN, 'Ann', '!trivia');
  await server.wait((e) => e.embed?.title === '🧠 Trivia time!');
  server.say(BOB, 'Bob', '!trivia');
  await server.wait((e) => e.content?.includes('already running'));

  for (let n = 1; n <= 15; n++) {
    const q = await nextQuestion(server, n);
    const wrong = LETTERS[(q.right + 1) % 4];
    const right = LETTERS[q.right];
    // Ann is right 10 times, then wrong. Her second click must not count.
    server.click(q.message, n <= 10 ? right : wrong, ANN);
    server.click(q.message, n <= 10 ? wrong : right, ANN);
    // Bob and Cat arrive in one bundled event. Bob is right 7 times and stops. Cat is always wrong.
    if (n <= 7) server.clickMany(q.message, [[right, BOB], [wrong, CAT], ['🍕', BOB]]);
    const answer = await server.wait((e) => e.type === 'edit' && e.message.id === q.message.id && /✅ \*\*/.test(e.embed.description));
    if (n === 1) {
      const locked = server.log.find((e) => e.type === 'edit' && e.embed.description.includes('Locked in'));
      assert.ok(locked, 'shows who has answered');
      assert.ok(!locked.embed.description.includes('✅'), 'does not give the answer away');
    }
    // A click after time is up must not count.
    server.click(q.message, right, CAT);
    assert.equal(q.message.id, answer.message.id);
  }

  const scores = await server.wait((e) => e.embed?.title === '🏁 Final scores');
  const all = await server.wait((e) => e.embed?.title?.startsWith('📋 Every question and guess'));
  if (process.env.SHOW) console.log(scores.embed, all.embed);
  // Bob has 7 points from 7 right. Ann has 10 right and 5 wrong, so 5 points.
  assert.match(scores.embed.description, /🏆 \*\*Bob\*\* wins with 7 points and 7 correct/);
  assert.match(scores.embed.description, /🥈 \*\*Ann\*\* · 5 points\n10 right, 5 wrong, 0 skipped · 67% accuracy\n✅{10}❌{5}/u);
  assert.match(scores.embed.description, /🥉 \*\*looked-up-3\*\* · −7 points\n0 right, 7 wrong, 8 skipped/);
  assert.match(all.embed.description, /\*\*1\. .+\*\*\nAnswer: \*\*.+\*\*\n✅ Ann, Bob\n❌ looked-up-3 \(.+\)/);
  assert.ok(server.log.some((e) => e.type === 'limited'));
  assert.ok(server.log.some((e) => e.type === 'unclick' && e.who === ANN));
  assert.equal(server.log.filter((e) => e.type === 'clear').length, 15);
  assert.equal(server.log.filter((e) => e.type === 'button').length, 60);

  server.say(CAT, 'Cat', '!trivia stats');
  const stats = await server.wait((e) => e.embed?.title === '📊 All-time scores');
  assert.match(stats.embed.description, /🥇 \*\*Bob\*\* · 7 points\n1 won of 1 played/);
  const saved = JSON.parse(readFileSync(`${dataDir}/trivia.json`, 'utf8'));
  assert.equal(saved.scores[GUILD][ANN].correct, 10);
  assert.equal(saved.used[CHANNEL].length, 15);
  assert.ok(!/error/i.test(output()), output());
});

test('stopping early, and playing without Manage Messages', { timeout: 60_000 }, async (t) => {
  const { server, dataDir } = await setup(t, { canManage: false });
  server.say(ANN, 'Ann', '!trivia');
  const first = await nextQuestion(server, 1);
  server.click(first.message, LETTERS[first.right], BOB);
  const second = await nextQuestion(server, 2);
  server.say(BOB, 'Bob', '!trivia stop');
  await server.wait((e) => e.content?.includes('Only the person who started'));
  server.say(ANN, 'Ann', '!trivia stop');
  const scores = await server.wait((e) => e.embed?.title === '🏁 Final scores', second.index);
  assert.match(scores.embed.description, /stopped after 1 of 15/);
  assert.match(scores.embed.description, /\*\*looked-up-2\*\* · 1 point\n/);
  assert.deepEqual(JSON.parse(readFileSync(`${dataDir}/trivia.json`, 'utf8')).scores, {});
  await server.wait((e) => e.embed?.title?.startsWith('📋'));
  await new Promise((r) => setTimeout(r, 300)); // let the bot finish the old game
  const after = server.log.length;
  server.say(BOB, 'Bob', '!trivia');
  await server.wait((e) => e.embed?.title === '🧠 Trivia time!', after);
});

test('a restart ends the game with a message', { timeout: 30_000 }, async (t) => {
  const { server, bot, exited } = await setup(t);
  server.say(ANN, 'Ann', '!trivia');
  await nextQuestion(server, 1);
  bot.kill('SIGTERM');
  await server.wait((e) => e.content?.includes('I have to restart'));
  assert.equal(await exited, 0);
});
