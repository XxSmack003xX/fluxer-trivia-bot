import { Client, Events } from '@fluxerjs/core';
import { loadQuestions } from './questions.mjs';
import { Runner } from './runner.mjs';
import { Store } from './store.mjs';

const env = (name, fallback) => process.env[name]?.trim() || fallback;

function number(name, fallback, min, max) {
  const value = Number(env(name, fallback));
  if (Number.isInteger(value) && value >= min && value <= max) return value;
  console.error(`${name} must be a whole number from ${min} to ${max}.`);
  process.exit(1);
}

const url = env('FLUXER_URL');
const token = env('FLUXER_BOT_TOKEN');
if (!url || !token) {
  console.error('Set FLUXER_URL and FLUXER_BOT_TOKEN in compose.yaml.');
  process.exit(1);
}
const winBy = env('WIN_BY', 'points').toLowerCase();
if (!['points', 'correct'].includes(winBy)) {
  console.error('WIN_BY must be "points" or "correct".');
  process.exit(1);
}

const dataDir = env('DATA_DIR', './data');
const total = number('QUESTIONS', 15, 1, 50);
let questions;
try {
  questions = loadQuestions(`${import.meta.dirname}/questions.json`, `${dataDir}/questions.json`, {
    onlyCustom: env('ONLY_CUSTOM_QUESTIONS', 'false').toLowerCase() === 'true',
  });
} catch (err) {
  console.error('Could not load the questions:', err.message);
  process.exit(1);
}
if (questions.length < total) {
  console.error(`A game needs ${total} questions, but there are only ${questions.length}.`);
  process.exit(1);
}

const store = new Store(`${dataDir}/trivia.json`);
store.save(); // warns right away if the data folder can't be written to

const runner = new Runner({
  questions,
  store,
  total,
  seconds: number('QUESTION_SECONDS', 20, 5, 300),
  breakSeconds: number('BREAK_SECONDS', 6, 1, 120),
  countdown: number('START_SECONDS', 10, 1, 300),
  winBy,
  prefix: env('PREFIX', '!'),
});
console.log(`Loaded ${questions.length} questions.`);

const client = await Client.fromDiscovery(url.replace(/\/+$/, ''), {
  // By default the library gives up on an edit or a reaction when Fluxer says to
  // slow down. Repeating those is harmless. Repeating a POST could send a
  // message twice, so the runner handles that itself.
  rest: { retryPolicy: ({ method, defaultRetries }) => (method.toUpperCase() === 'POST' ? 0 : defaultRetries) },
});

client.on('error', (err) => console.error('Connection error:', err));
client.on(Events.Ready, () => console.log(`Online as ${client.user?.username}`));

client.on(Events.MessageCreate, async (message) => {
  if (message.author.bot) return;
  try {
    await runner.command(message);
  } catch (err) {
    console.error('Could not handle a message:', err);
  }
});

function click(messageId, userId, emoji, member) {
  if (!runner.byMessage.has(messageId) || userId === client.user?.id) return;
  const user = member?.user ?? client.users.get(userId);
  if (user?.bot) return;
  const known = user && !user.partial;
  const name = known ? member?.displayName ?? user.globalName ?? user.username : '';
  const run = runner.byMessage.get(messageId);
  const counted = runner.click({ messageId, userId, emoji: emoji.name, name });
  if (counted && !known && run.game.players.get(userId) === 'Player') {
    // Count the click first, because looking up the name takes a moment.
    client.users.fetch(userId)
      .then((found) => runner.rename(run, userId, found.globalName ?? found.username))
      .catch((err) => console.warn('Could not look up a player name:', err.message));
  }
}

client.on(Events.MessageReactionAdd, ({ messageId, userId, emoji, member }) => click(messageId, userId, emoji, member));
// Fluxer can bundle many quick clicks into one event.
client.on(Events.MessageReactionAddMany, ({ messageId, reactions }) => {
  for (const { userId, emoji, member } of reactions) click(messageId, userId, emoji, member);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, async () => {
    // Docker waits 10 seconds before it kills the bot.
    await Promise.race([runner.shutdown(), new Promise((r) => setTimeout(r, 8000))]);
    await client.destroy().catch(() => {});
    process.exit(0);
  });
}

await client.login(token);
