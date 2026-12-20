# Trivia bot for Fluxer

A multiple-choice trivia game for a channel on your self-hosted Fluxer server.
Everyone plays together by clicking an answer under each question.

- 15 questions per game, picked from 240 built-in ones in 8 categories
- One guess per question. Your first click is final.
- Right answer: +1 point. Wrong answer: −1 point. No answer: 0.
- At the end: the winner, everyone's scores, and every question with who guessed what
- All-time scores for your community

**About the buttons:** Fluxer doesn't let bots show real buttons yet. The bot
puts 🇦 🇧 🇨 🇩 reactions under each question instead, and players click those. It
removes each click right away so others can't copy it, and lists who has locked in
an answer.

## Set up

You need Docker with Compose.

1. On your Fluxer server, open User Settings > Applications. Create an
   application, generate a bot token, and invite the bot to your community with
   these permissions: View Channel, Send Messages, Embed Links, Read Message
   History, Add Reactions and Manage Messages.
2. Save [`compose.yaml`](compose.yaml) in an empty folder, or paste it into a tool
   like Portainer.
3. Fill in `FLUXER_URL` and `FLUXER_BOT_TOKEN`.
4. Run `docker compose up -d`. Docker pulls the ready-made image from
   `ghcr.io/xxsmack003xx/fluxer-trivia-bot`, for x86 and ARM servers.

`docker compose logs -f` should show `Online as ...`.

To update, run `docker compose pull`, then `docker compose up -d`.

## Commands

| Command | What it does |
|---|---|
| `!trivia` | Start a game |
| `!trivia stop` | End the game early (the person who started it, or anyone with Manage Messages) |
| `!trivia stats` | Show all-time scores |
| `!trivia help` | Show the commands |

Each channel has one game at a time. Players can join at any question. Games that
are stopped early don't count toward the all-time scores.

## Settings

Change these in `compose.yaml`, then run `docker compose up -d`.

| Setting | Default | What it does |
|---|---|---|
| `PREFIX` | `!` | Start of every command |
| `QUESTIONS` | `15` | Questions in one game |
| `QUESTION_SECONDS` | `20` | Time to answer |
| `BREAK_SECONDS` | `6` | How long the answer is shown |
| `START_SECONDS` | `10` | Time before the first question |
| `WIN_BY` | `points` | `points` (right minus wrong) or `correct` (most right answers). The other one breaks ties. |
| `ONLY_CUSTOM_QUESTIONS` | `false` | Play only with your own questions |

## Add your own questions

Make a file called `questions.json`. The right answer comes first, then three
wrong ones. The bot mixes the order.

```json
{
  "Our community": [
    ["Who started this server?", "Alex", "Sam", "Robin", "Charlie"]
  ]
}
```

Copy it in and restart:

```
docker compose cp questions.json bot:/data/questions.json
docker compose restart bot
```

## If something goes wrong

- **It can't find the Fluxer server:** open
  `https://your-domain/.well-known/fluxer` in a browser. If that works but the
  bot fails, Cloudflare may be challenging it. Turn Bot Fight Mode off.
- **Token rejected:** the token must come from your own server, not fluxer.com
  or Discord.
- **Clicks stay visible:** give the bot Manage Messages in that channel. If your
  community requires two-factor authentication for moderation, the bot's owner
  may need it turned on too. The game still works without this.
- **Scores are lost after a restart:** the bot can't write to its data folder,
  and the log says so. Run
  `docker compose exec --user 0:0 bot chown -R node:node /data`, then
  `docker compose restart bot`.

## Build it yourself

Clone this repository, then run
`docker build -t ghcr.io/xxsmack003xx/fluxer-trivia-bot:latest .` and
`docker compose up -d`.
