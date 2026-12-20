// Builds the messages the bot shows.
export const LETTERS = ['🇦', '🇧', '🇨', '🇩'];
const BLUE = 0x4a7dff;
const GREEN = 0x2fa866;
const GOLD = 0xe8b923;
const PAGE = 3500; // Fluxer allows 4096 characters in one embed description

export const cleanName = (name) => String(name ?? '')
  .replace(/[`@*_~|<>\\[\]\n\r]/g, '').trim().slice(0, 32);

const points = (n) => `${n < 0 ? `−${-n}` : n} ${Math.abs(n) === 1 ? 'point' : 'points'}`;
const accuracy = ({ correct, wrong }) => `${Math.round((100 * correct) / (correct + wrong))}%`;
const medal = (place) => ['🥇', '🥈', '🥉'][place - 1] ?? `**${place}.**`;

/** Joins names, cutting off long lists. */
function names(list, limit = 700) {
  let text = '';
  for (let i = 0; i < list.length; i++) {
    const next = text ? `${text}, ${list[i]}` : list[i];
    if (next.length > limit) return `${text} and ${list.length - i} more`;
    text = next;
  }
  return text;
}

/** Packs blocks of text into as few embeds as possible. */
function paginate(title, blocks, color) {
  const pages = [''];
  for (const block of blocks) {
    const last = pages[pages.length - 1];
    if (last && last.length + block.length + 2 > PAGE) pages.push(block);
    else pages[pages.length - 1] = last ? `${last}\n\n${block}` : block;
  }
  return pages.map((description, i) => ({
    title: pages.length > 1 ? `${title} (${i + 1}/${pages.length})` : title,
    description,
    color,
  }));
}

const heading = (game, number, question) => `Question ${number} of ${game.total} · ${question.category}`;

export function introPage(game, { by, seconds, countdown }) {
  return {
    title: '🧠 Trivia time!',
    description: [
      `**${by}** started a game of ${game.total} questions. Anyone can play.`,
      `Click 🇦 🇧 🇨 or 🇩 under a question to answer. You have ${seconds} seconds and **one guess**, so your first click is final.`,
      '✅ Right: **+1 point**\n❌ Wrong: **−1 point**\n➖ No answer: 0 points',
      `First question in ${countdown} seconds.`,
    ].join('\n\n'),
    color: BLUE,
  };
}

export function questionPage(game, round, { seconds }) {
  const { question, guesses } = round;
  const locked = [...guesses.keys()].map((id) => game.players.get(id));
  return {
    title: heading(game, game.rounds.length + 1, question),
    description: [
      `**${question.text}**`,
      question.options.map((option, i) => `${LETTERS[i]} ${option}`).join('\n'),
      locked.length ? `🔒 Locked in: ${names(locked)}` : '🔒 No answers yet',
    ].join('\n\n'),
    color: BLUE,
    footer: { text: `${seconds} seconds · one guess · right +1, wrong −1` },
  };
}

/** Who got a finished question right and wrong. */
function outcome(game, { question, guesses }) {
  const right = [];
  const wrong = question.options.map(() => []);
  for (const [id, choice] of guesses) {
    (choice === question.correct ? right : wrong[choice]).push(game.players.get(id));
  }
  const lines = [];
  if (right.length) lines.push(`✅ ${names(right)}`);
  wrong.forEach((list, i) => {
    if (list.length) lines.push(`❌ ${names(list, 400)} (${question.options[i]})`);
  });
  return lines.length ? lines.join('\n') : 'Nobody answered.';
}

export function answerPage(game, round, { next }) {
  const { question } = round;
  const more = game.rounds.length < game.total;
  return {
    title: heading(game, game.rounds.length, question),
    description: [
      `**${question.text}**`,
      question.options.map((option, i) => (i === question.correct ? `✅ **${option}**` : `${LETTERS[i]} ${option}`)).join('\n'),
      outcome(game, round),
    ].join('\n\n'),
    color: GREEN,
    footer: { text: more ? `Next question in ${next} seconds` : 'That was the last question' },
  };
}

/** The pages shown at the end: final scores, then every question and guess. */
export function resultPages(game, { stopped = false } = {}) {
  const rows = game.standings();
  const ending = stopped ? `The game was stopped after ${game.rounds.length} of ${game.total} questions.` : null;
  if (!rows.length) {
    return [{ title: '🏁 Game over', description: ending ?? 'Nobody played this time.', color: GOLD }];
  }
  const winners = game.winners(rows);
  const best = winners[0];
  const headline = !best
    ? 'Nobody got a question right, so there is no winner.'
    : winners.length === 1
      ? `🏆 **${best.name}** wins with ${points(best.points)} and ${best.correct} correct!`
      : `🏆 It's a tie! ${names(winners.map((w) => `**${w.name}**`))} win with ${points(best.points)} and ${best.correct} correct each!`;

  const scores = rows.map((row) => [
    `${medal(row.place)} **${row.name}** · ${points(row.points)}`,
    `${row.correct} right, ${row.wrong} wrong, ${row.skipped} skipped · ${accuracy(row)} accuracy`,
    row.marks.map((m) => (m === null ? '➖' : m ? '✅' : '❌')).join(''),
  ].join('\n'));

  const questions = game.rounds.map((round, i) => [
    `**${i + 1}. ${round.question.text}**`,
    `Answer: **${round.question.options[round.question.correct]}**`,
    outcome(game, round),
  ].join('\n'));

  return [
    ...paginate('🏁 Final scores', [ending, headline, ...scores].filter(Boolean), GOLD),
    ...paginate('📋 Every question and guess', questions, BLUE),
  ];
}

export function allTimePage(scores) {
  if (!scores.length) {
    return { title: '📊 All-time scores', description: 'No finished games yet.', color: GOLD };
  }
  const list = scores.slice(0, 20).map((s, i) => [
    `${medal(i + 1)} **${s.name}** · ${points(s.points)}`,
    `${s.wins} won of ${s.games} played · ${s.correct} right, ${s.wrong} wrong · ${accuracy(s)} accuracy`,
  ].join('\n'));
  return {
    title: '📊 All-time scores',
    description: list.join('\n\n'),
    color: GOLD,
    ...(scores.length > 20 ? { footer: { text: `Top 20 of ${scores.length} players` } } : {}),
  };
}

export function helpPage(p, { total, seconds }) {
  return {
    title: '🧠 Trivia',
    description: [
      `A game has ${total} multiple-choice questions. Click a letter under the question to answer within ${seconds} seconds. Your first click is final. A right answer is worth +1 point and a wrong one −1.`,
      [
        `\`${p}trivia\` start a game`,
        `\`${p}trivia stop\` end the game early`,
        `\`${p}trivia stats\` show all-time scores`,
        `\`${p}trivia help\` show this message`,
      ].join('\n'),
    ].join('\n\n'),
    color: BLUE,
  };
}
