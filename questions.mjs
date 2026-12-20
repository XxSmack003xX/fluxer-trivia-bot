// Loads question files and picks questions for a game.
//
// File format: { "Category": [["Question?", "Right answer", "Wrong", "Wrong", "Wrong"], ...] }
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';

export function parseQuestions(data, file) {
  const questions = [];
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error(`${file}: expected { "Category": [ ... ] }`);
  }
  for (const [category, entries] of Object.entries(data)) {
    if (!Array.isArray(entries)) throw new Error(`${file}: "${category}" must be a list of questions`);
    entries.forEach((entry, i) => {
      const ok = Array.isArray(entry) && entry.length === 5 && entry.every((s) => typeof s === 'string' && s.trim());
      if (!ok) {
        throw new Error(`${file}: question ${i + 1} in "${category}" must be ["Question", "Right answer", "Wrong", "Wrong", "Wrong"]`);
      }
      const [text, ...answers] = entry.map((s) => s.trim());
      if (new Set(answers.map((s) => s.toLowerCase())).size !== 4) {
        throw new Error(`${file}: question ${i + 1} in "${category}" has the same answer twice`);
      }
      if (text.length > 500 || answers.some((s) => s.length > 150)) {
        throw new Error(`${file}: question ${i + 1} in "${category}" is too long`);
      }
      questions.push({ id: createHash('sha1').update(text).digest('hex').slice(0, 12), category, text, answers });
    });
  }
  return questions;
}

export function loadQuestions(builtIn, custom, { onlyCustom = false } = {}) {
  const read = (file) => parseQuestions(JSON.parse(readFileSync(file, 'utf8')), file);
  const own = existsSync(custom) ? read(custom) : [];
  return onlyCustom && own.length ? own : [...read(builtIn), ...own];
}

export function shuffle(list, random = Math.random) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Picks questions that aren't in `used`, and mixes the order of their answers.
 * Once too few unused ones are left, it starts over.
 * Returns the questions and the new list of used ids.
 */
export function pickQuestions(all, count, used = [], random = Math.random) {
  const seen = new Set(used);
  const fresh = shuffle(all.filter((q) => !seen.has(q.id)), random);
  const startOver = fresh.length < count;
  const rest = startOver ? shuffle(all.filter((q) => seen.has(q.id)), random) : [];
  const picked = [...fresh, ...rest].slice(0, count);
  return {
    used: [...(startOver ? [] : used), ...picked.map((q) => q.id)],
    questions: shuffle(picked, random).map(({ id, category, text, answers }) => {
      const options = shuffle(answers, random);
      return { id, category, text, options, correct: options.indexOf(answers[0]) };
    }),
  };
}
