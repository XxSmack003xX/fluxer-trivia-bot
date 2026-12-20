// Runs games in channels: asks questions, collects clicks, shows results.
import { setTimeout as delay } from 'node:timers/promises';
import { TriviaGame } from './game.mjs';
import { LETTERS, allTimePage, answerPage, cleanName, helpPage, introPage, questionPage, resultPages } from './pages.mjs';
import { pickQuestions } from './questions.mjs';

// Fluxer allows 30 reaction changes per 10 seconds in a channel. Staying well
// under that keeps the buttons of the next question from being delayed.
const MAX_UNCLICKS = 12;

const status = (err) => err?.statusCode ?? err?.status;

/** Sends a message, waiting and trying again if Fluxer says to slow down. */
async function post(message, page) {
  const body = { embeds: [page], allowedMentions: { parse: [] } };
  for (let attempt = 0; ; attempt++) {
    try {
      return await message.send(body);
    } catch (err) {
      if (status(err) !== 429 || attempt >= 4) throw err;
      await delay(Math.min(Math.max((err.retryAfter ?? 1) * 1000, 500), 30_000));
    }
  }
}

export class Runner {
  constructor({ questions, store, total, seconds, breakSeconds, countdown = 10, winBy, prefix, editEvery = 1500 }) {
    Object.assign(this, { questions, store, total, seconds, breakSeconds, countdown, winBy, prefix, editEvery });
    this.games = new Map(); // channel id -> running game
    this.byMessage = new Map(); // question message id -> running game
  }

  /** Handles a chat message. Returns a promise while a game it started is running. */
  async command(message) {
    const text = (message.content ?? '').trim();
    const [word, action = 'start', extra] = text.toLowerCase().split(/\s+/);
    if (word !== `${this.prefix}trivia`.toLowerCase() || extra) return;

    switch (action) {
      case 'start':
      case 'play':
        return this.start(message);
      case 'stop':
      case 'end':
        return this.stop(message);
      case 'stats':
      case 'scores':
        return void await post(message, allTimePage(this.store.scores(message.guildId ?? message.channelId)));
      default:
        return void await post(message, helpPage(this.prefix, this));
    }
  }

  async start(message) {
    const { channelId } = message;
    if (this.games.has(channelId)) {
      await message.reply(`A game is already running here. Click a letter to join in, or end it with \`${this.prefix}trivia stop\`.`, { ping: false });
      return;
    }
    const { questions, used } = pickQuestions(this.questions, this.total, this.store.used(channelId));
    const run = {
      game: new TriviaGame(questions, { winBy: this.winBy }),
      message,
      startedBy: message.author.id,
      abort: new AbortController(),
      canUnclick: true,
    };
    this.games.set(channelId, run);
    this.store.setUsed(channelId, used);

    try {
      await this.play(run);
    } catch (err) {
      if (!run.abort.signal.aborted) {
        console.error('A game ended because of an error:', err);
        run.game.cancel();
        const why = status(err) === 403
          ? "I'm missing a permission here. I need View Channel, Send Messages, Embed Links, Read Message History, Add Reactions and Manage Messages."
          : 'Something went wrong. The details are in my log.';
        await message.send(`The trivia game had to stop. ${why}`).catch(() => {});
        return;
      }
      run.game.cancel();
      const note = run.shutdown ? ' I have to restart. Start a new game in a minute.' : '';
      await message.send(`🛑 Trivia stopped.${note}`).catch(() => {});
      if (run.game.rounds.length) await this.showResults(run, { stopped: true });
    } finally {
      this.games.delete(channelId);
    }
  }

  async stop(message) {
    const run = this.games.get(message.channelId);
    if (!run) {
      await message.reply(`No game is running here. Start one with \`${this.prefix}trivia\`.`, { ping: false });
      return;
    }
    const allowed = message.author.id === run.startedBy || message.member?.permissions.has('ManageMessages');
    if (!allowed) {
      await message.reply('Only the person who started the game or a moderator can stop it.', { ping: false });
      return;
    }
    run.abort.abort();
  }

  /** Ends every game, for when the bot shuts down. */
  async shutdown() {
    for (const run of this.games.values()) {
      run.shutdown = true;
      run.abort.abort();
    }
    while (this.games.size) await delay(50);
  }

  async play(run) {
    const { game, message } = run;
    const { signal } = run.abort;
    await post(message, introPage(game, {
      by: cleanName(message.member?.displayName ?? message.author.globalName ?? message.author.username) || 'Someone',
      seconds: this.seconds,
      countdown: this.countdown,
    }));
    await delay(this.countdown * 1000, null, { signal });

    while (game.rounds.length < game.total) {
      await this.ask(run);
      const pause = delay(this.breakSeconds * 1000, null, { signal });
      // After the last question there is nothing left to stop.
      await (game.rounds.length < game.total ? pause : pause.catch(() => {}));
    }

    const rows = game.standings();
    if (rows.length) this.store.addGame(message.guildId ?? message.channelId, rows, game.winners(rows));
    await this.showResults(run);
  }

  async ask(run) {
    const { game } = run;
    const { signal } = run.abort;
    signal.throwIfAborted();
    const round = game.open();
    const sent = await post(run.message, questionPage(game, round, this));
    Object.assign(run, { sent, round, unclicks: [], unclicked: 0, editing: null });
    this.byMessage.set(sent.id, run);

    try {
      for (const letter of LETTERS) {
        signal.throwIfAborted();
        await sent.react(letter);
      }
      await delay(this.seconds * 1000, null, { signal });
    } finally {
      round.open = false;
      this.byMessage.delete(sent.id);
      run.unclicks.length = 0;
      await run.editing; // so a late "locked in" edit can't overwrite the answer
    }

    game.close();
    await sent.edit({ embeds: [answerPage(game, round, { next: this.breakSeconds })] })
      .catch(async (err) => {
        // The question may have been deleted by someone. Show the answer anyway.
        if (status(err) !== 404) throw err;
        await post(run.message, answerPage(game, round, { next: this.breakSeconds }));
      });
    if (run.canUnclick) {
      await sent.removeAllReactions().catch((err) => this.unclickFailed(run, err));
    }
  }

  /** Handles one click. `name` may be empty if it isn't known. */
  click({ messageId, userId, emoji, name }) {
    const run = this.byMessage.get(messageId);
    const choice = LETTERS.indexOf(emoji);
    if (!run?.round.open) return false;
    const counted = choice >= 0 && run.game.guess(userId, cleanName(name), choice);
    this.unclick(run, emoji, userId);
    if (counted) this.refresh(run);
    return counted;
  }

  /** Fills in a player's name once it's known. */
  rename(run, userId, name) {
    const clean = cleanName(name);
    if (!clean) return;
    run.game.players.set(userId, clean);
    if (run.round.open) this.refresh(run);
  }

  /** Takes a click back off the message, so others can't copy the answer. */
  unclick(run, emoji, userId) {
    if (!run.canUnclick || !run.message.guildId || run.unclicked >= MAX_UNCLICKS) return;
    run.unclicked++;
    run.unclicks.push([emoji, userId]);
    if (run.unclicking) return;
    run.unclicking = (async () => {
      while (run.unclicks.length && run.canUnclick) {
        const { sent } = run;
        const [letter, user] = run.unclicks.shift();
        await sent.removeReaction(letter, user).catch((err) => this.unclickFailed(run, err));
      }
    })().finally(() => { run.unclicking = null; });
  }

  unclickFailed(run, err) {
    if (status(err) === 404) return; // already gone
    if (status(err) === 403) {
      run.canUnclick = false;
      console.warn('No Manage Messages permission, so clicks stay visible to other players.');
    } else {
      console.warn('Could not remove a click:', err.message);
    }
  }

  /** Updates the "Locked in" line, at most once per `editEvery` milliseconds. */
  refresh(run) {
    run.stale = true;
    if (run.editing) return;
    const { round, sent } = run;
    run.editing = (async () => {
      while (run.stale && round.open) {
        run.stale = false;
        await sent.edit({ embeds: [questionPage(run.game, round, this)] })
          .catch((err) => console.warn('Could not update a question:', err.message));
        const until = Date.now() + this.editEvery;
        while (round.open && Date.now() < until) await delay(50);
      }
      run.stale = false;
    })().finally(() => { if (run.round === round) run.editing = null; });
  }

  async showResults(run, options) {
    for (const page of resultPages(run.game, options)) await post(run.message, page);
  }
}
