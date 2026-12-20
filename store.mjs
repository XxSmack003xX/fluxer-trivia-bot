// Keeps all-time scores and recently used questions in one JSON file.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export class Store {
  constructor(file) {
    this.file = file;
    this.data = { scores: {}, used: {} };
    try {
      const saved = JSON.parse(readFileSync(file, 'utf8'));
      this.data = { scores: saved.scores ?? {}, used: saved.used ?? {} };
    } catch (err) {
      if (err.code !== 'ENOENT') {
        console.error(`Could not read ${file}, so scores start from zero. The old file is kept as ${file}.bad.`, err);
        try { renameSync(file, `${file}.bad`); } catch { /* nothing more to do */ }
      }
    }
  }

  save() {
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      writeFileSync(`${this.file}.tmp`, JSON.stringify(this.data));
      renameSync(`${this.file}.tmp`, this.file);
    } catch (err) {
      // Games still work, but all-time scores are lost when the bot restarts.
      console.error(`Could not save ${this.file}. Check that the bot can write to its data folder.`, err);
    }
  }

  used(channelId) {
    return this.data.used[channelId] ?? [];
  }

  setUsed(channelId, ids) {
    this.data.used[channelId] = ids;
    this.save();
  }

  /** Adds a finished game to the community's all-time scores. */
  addGame(place, rows, winners) {
    const won = new Set(winners.map((row) => row.id));
    const scores = (this.data.scores[place] ??= {});
    for (const row of rows) {
      const s = (scores[row.id] ??= { games: 0, wins: 0, points: 0, correct: 0, wrong: 0 });
      s.name = row.name;
      s.games += 1;
      s.wins += won.has(row.id) ? 1 : 0;
      s.points += row.points;
      s.correct += row.correct;
      s.wrong += row.wrong;
    }
    this.save();
  }

  scores(place) {
    return Object.values(this.data.scores[place] ?? {})
      .sort((a, b) => b.points - a.points || b.wins - a.wins || a.name.localeCompare(b.name));
  }
}
