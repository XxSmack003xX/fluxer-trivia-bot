import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TriviaGame } from '../game.mjs';
import { cleanName, resultPages, answerPage } from '../pages.mjs';
import { loadQuestions, parseQuestions, pickQuestions } from '../questions.mjs';

const bank = loadQuestions(`${import.meta.dirname}/../questions.json`, '/nonexistent');
const make = (n, options) => new TriviaGame(pickQuestions(bank, n).questions, options);

/** Plays a game from strings like { ann: '+-. ' }: right, wrong, no answer. */
function play(scripts, options) {
  const total = Math.max(...Object.values(scripts).map((s) => s.length));
  const game = make(total, options);
  for (let i = 0; i < total; i++) {
    const { question } = game.open();
    for (const [name, s] of Object.entries(scripts)) {
      if (s[i] === '+') game.guess(name, name, question.correct);
      if (s[i] === '-') game.guess(name, name, (question.correct + 1) % 4);
    }
    game.close();
  }
  return game;
}

test('the built-in questions are valid, unique and enough for many games', () => {
  assert.equal(new Set(bank.map((q) => q.id)).size, bank.length);
  assert.ok(bank.length >= 200);
});

test('a right answer adds a point and a wrong one takes a point', () => {
  const [ann, bob] = play({ ann: '++-.', bob: '---.' }).standings();
  assert.deepEqual([ann.points, ann.correct, ann.wrong, ann.skipped], [1, 2, 1, 1]);
  assert.equal(bob.points, -3);
});

test('only the first guess counts, and none after time is up', () => {
  const game = make(1);
  const { question } = game.open();
  assert.equal(game.guess('a', 'Ann', (question.correct + 1) % 4), true);
  assert.equal(game.guess('a', 'Ann', question.correct), false);
  assert.equal(game.guess('b', 'Bob', 9), false);
  game.close();
  assert.equal(game.guess('b', 'Bob', question.correct), false);
  assert.equal(game.standings()[0].points, -1);
  assert.equal(game.standings().length, 1);
});

test('WIN_BY decides the winner', () => {
  const scripts = { guesser: '+++---', careful: '++....' };
  assert.deepEqual(play(scripts).winners().map((w) => w.id), ['careful']);
  assert.deepEqual(play(scripts, { winBy: 'correct' }).winners().map((w) => w.id), ['guesser']);
});

test('ties share first place, and nobody wins without a right answer', () => {
  const game = play({ a: '+.', b: '.+', c: '-.' });
  assert.deepEqual(game.standings().map((r) => r.place), [1, 1, 3]);
  assert.equal(game.winners().length, 2);
  assert.equal(play({ a: '--' }).winners().length, 0);
});

test('questions do not repeat until the bank runs out', () => {
  let used = [];
  const seen = new Set();
  for (let i = 0; i < Math.floor(bank.length / 15); i++) {
    const picked = pickQuestions(bank, 15, used);
    used = picked.used;
    for (const q of picked.questions) {
      assert.ok(!seen.has(q.id));
      seen.add(q.id);
      assert.equal(q.options[q.correct], bank.find((b) => b.id === q.id).answers[0]);
    }
  }
  const again = pickQuestions(bank, 15, used);
  assert.equal(new Set(again.questions.map((q) => q.id)).size, 15);
  assert.equal(again.used.length, 15);
});

test('bad question files are explained', () => {
  assert.throws(() => parseQuestions({ A: [['Q', 'a', 'b', 'c']] }, 'x.json'), /question 1 in "A"/);
  assert.throws(() => parseQuestions({ A: [['Q', 'a', 'a', 'b', 'c']] }, 'x.json'), /same answer twice/);
  assert.throws(() => parseQuestions([], 'x.json'), /expected/);
});

test('pages stay inside Fluxer limits with 200 players', () => {
  const scripts = {};
  for (let i = 0; i < 200; i++) scripts[`${'x'.repeat(28)}${i}`] = Array.from({ length: 15 }, (_, q) => '+-.'[(i + q) % 3]).join('');
  const game = play(scripts);
  const pages = [...resultPages(game), ...game.rounds.map((r) => answerPage(game, r, { next: 5 }))];
  for (const page of pages) {
    assert.ok(page.description.length <= 4096, `${page.title}: ${page.description.length}`);
    assert.ok(page.title.length <= 256);
  }
  assert.ok(Object.keys(scripts).every((name) => pages.some((p) => p.description.includes(name))));
});

test('names cannot break the formatting', () => {
  assert.equal(cleanName('**@everyone** `x`\n'), 'everyone x');
});
