// The rules of one trivia game. Nothing in here talks to Fluxer.
export class TriviaGame {
  /** @param questions [{ category, text, options: [4 strings], correct: index }] */
  constructor(questions, { winBy = 'points' } = {}) {
    this.questions = questions;
    this.winBy = winBy;
    this.players = new Map(); // user id -> name
    this.rounds = []; // finished questions: { question, guesses: Map(user id -> option index) }
    this.round = null; // the question being asked
  }

  get total() {
    return this.questions.length;
  }

  open() {
    this.round = { question: this.questions[this.rounds.length], guesses: new Map(), open: true };
    return this.round;
  }

  /** Records a guess. Only the first one per player and question counts. */
  guess(userId, name, choice) {
    const round = this.round;
    if (!round?.open || !(choice in round.question.options)) return false;
    if (round.guesses.has(userId)) return false;
    round.guesses.set(userId, choice);
    if (name || !this.players.has(userId)) this.players.set(userId, name || 'Player');
    return true;
  }

  /** Ends the current question and adds it to the results. */
  close() {
    const round = this.round;
    round.open = false;
    this.rounds.push(round);
    this.round = null;
    return round;
  }

  /** Drops the current question without scoring it. */
  cancel() {
    if (this.round) this.round.open = false;
    this.round = null;
  }

  /** Everyone who made a scored guess, best first. Tied players share a place. */
  standings() {
    const rows = [];
    for (const [id, name] of this.players) {
      const marks = this.rounds.map(({ question, guesses }) => {
        if (!guesses.has(id)) return null;
        return guesses.get(id) === question.correct;
      });
      const correct = marks.filter((m) => m === true).length;
      const wrong = marks.filter((m) => m === false).length;
      if (correct + wrong === 0) continue;
      rows.push({ id, name, marks, correct, wrong, skipped: marks.length - correct - wrong, points: correct - wrong });
    }
    const [first, second] = this.winBy === 'correct' ? ['correct', 'points'] : ['points', 'correct'];
    const compare = (a, b) => b[first] - a[first] || b[second] - a[second];
    rows.sort((a, b) => compare(a, b) || a.name.localeCompare(b.name));
    rows.forEach((row, i) => {
      row.place = i > 0 && compare(rows[i - 1], row) === 0 ? rows[i - 1].place : i + 1;
    });
    return rows;
  }

  /** First place, shared if tied. Empty if nobody got anything right. */
  winners(rows = this.standings()) {
    return rows.filter((row) => row.place === 1 && row.correct > 0);
  }
}
