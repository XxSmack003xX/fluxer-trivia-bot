// A small stand-in for a Fluxer server: discovery, gateway, messages, reactions.
import { createServer } from 'node:http';
import { WebSocketServer } from 'ws';

export const BOT = { id: '100000000000000001', username: 'TriviaBot', discriminator: '0001', bot: true };
export const GUILD = '200000000000000001';
export const CHANNEL = '300000000000000001';

export async function startFakeFluxer({ canManage = true, limitEvery = 0 } = {}) {
  const sockets = new Set();
  const messages = new Map(); // id -> { ...message, reacted: Map(emoji -> Set(user id)) }
  const log = [];
  const waiting = new Set();
  let nextId = 400000000000000000n;
  let seq = 0;
  let writes = 0;

  const send = (t, d) => {
    for (const ws of sockets) ws.send(JSON.stringify({ op: 0, t, s: ++seq, d }));
  };
  const notice = (entry) => {
    log.push(entry);
    for (const check of [...waiting]) check();
  };
  const newMessage = (author, body, member) => ({
    id: String(nextId++), channel_id: CHANNEL, guild_id: GUILD, author, member, type: 0, flags: 0, pinned: false,
    mention_everyone: false, tts: false, timestamp: new Date().toISOString(), edited_timestamp: null,
    content: body.content ?? '', embeds: body.embeds ?? [], attachments: [], mentions: [], mention_roles: [], reacted: new Map(),
  });
  const wire = ({ reacted, ...message }) => message;

  const http = createServer(async (req, res) => {
    const origin = `http://127.0.0.1:${http.address().port}`;
    const url = new URL(req.url, origin);
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const reply = (code, body, headers = {}) => {
      res.writeHead(code, { 'Content-Type': 'application/json', ...headers });
      res.end(body === undefined ? undefined : JSON.stringify(body));
    };

    if (url.pathname === '/.well-known/fluxer') {
      const ws = origin.replace('http', 'ws');
      return reply(200, {
        api_code_version: 1,
        endpoints: {
          api: `${origin}/api`, api_client: `${origin}/api`, api_public: `${origin}/api`, gateway: `${ws}/gateway`,
          media: origin, static_cdn: origin, marketing: origin, admin: origin, invite: origin, gift: origin, webapp: origin,
        },
      });
    }
    const path = decodeURIComponent(url.pathname).replace(/^\/api\/v1/, '');
    if (req.headers.authorization !== 'Bot test-token') return reply(401, { code: 'UNAUTHORIZED', message: 'Bad token' });
    if (path === '/gateway/bot') {
      return reply(200, {
        url: `${origin.replace('http', 'ws')}/gateway`, shards: 1,
        session_start_limit: { total: 1000, remaining: 999, reset_after: 1000, max_concurrency: 1 },
      });
    }
    if (path === '/users/@me') return reply(200, BOT);
    const user = path.match(/^\/users\/(\d+)$/);
    if (user) return reply(200, { id: user[1], username: `looked-up-${user[1].slice(-1)}`, discriminator: '0', global_name: null });

    if (req.method !== 'GET' && limitEvery && ++writes % limitEvery === 0) {
      notice({ type: 'limited', method: req.method });
      return reply(429, { code: 'RATE_LIMITED', message: 'Slow down', retry_after: 0.05 }, { 'Retry-After': '0.05' });
    }

    const body = raw ? JSON.parse(raw) : {};
    if (req.method === 'POST' && path === `/channels/${CHANNEL}/messages`) {
      const message = newMessage(BOT, body);
      messages.set(message.id, message);
      reply(200, wire(message));
      send('MESSAGE_CREATE', wire(message));
      return notice({ type: 'post', message, embed: body.embeds?.[0], content: body.content });
    }
    const match = path.match(/^\/channels\/\d+\/messages\/(\d+)(?:\/reactions(?:\/([^/]+)(?:\/(.+))?)?)?$/);
    const message = match && messages.get(match[1]);
    if (!message) return reply(404, { code: 'UNKNOWN_MESSAGE', message: `No such thing: ${req.method} ${path}` });
    const [, , emoji, who] = match;
    const reactions = path.includes('/reactions');

    if (req.method === 'PATCH') {
      message.embeds = body.embeds;
      reply(200, wire(message));
      return notice({ type: 'edit', message, embed: body.embeds[0] });
    }
    if (req.method === 'PUT' && who === '@me') {
      if (!message.reacted.has(emoji)) message.reacted.set(emoji, new Set());
      message.reacted.get(emoji).add(BOT.id);
      reply(204);
      send('MESSAGE_REACTION_ADD', { user_id: BOT.id, channel_id: CHANNEL, message_id: message.id, guild_id: GUILD, emoji: { name: emoji } });
      return notice({ type: 'button', message, emoji });
    }
    if (req.method === 'DELETE' && reactions) {
      if (!canManage) return reply(403, { code: 'MISSING_PERMISSIONS', message: 'Missing permissions' });
      if (!emoji) message.reacted.clear();
      else message.reacted.get(emoji)?.delete(who);
      reply(204);
      return notice({ type: emoji ? 'unclick' : 'clear', message, emoji, who });
    }
    return reply(404, { code: 'NOT_FOUND', message: `Not simulated: ${req.method} ${path}` });
  });

  const wss = new WebSocketServer({ server: http });
  wss.on('connection', (ws) => {
    sockets.add(ws);
    ws.on('close', () => sockets.delete(ws));
    ws.send(JSON.stringify({ op: 10, d: { heartbeat_interval: 30000 } }));
    ws.on('message', (data) => {
      const { op } = JSON.parse(data);
      if (op === 1) ws.send(JSON.stringify({ op: 11 }));
      if (op === 2) {
        send('READY', { v: 1, user: BOT, guilds: [], session_id: 'test', application: { id: BOT.id, flags: 0 } });
        notice({ type: 'ready' });
      }
    });
  });
  await new Promise((resolve) => http.listen(0, '127.0.0.1', resolve));

  const account = (id, name) => ({ id, username: name, discriminator: '0', global_name: name });
  return {
    url: `http://127.0.0.1:${http.address().port}`,
    log,
    say(id, name, content) {
      const message = newMessage(account(id, name), { content });
      messages.set(message.id, message);
      send('MESSAGE_CREATE', wire(message));
    },
    click(message, emoji, id) {
      if (!message.reacted.has(emoji)) message.reacted.set(emoji, new Set());
      message.reacted.get(emoji).add(id);
      send('MESSAGE_REACTION_ADD', { user_id: id, channel_id: CHANNEL, message_id: message.id, guild_id: GUILD, emoji: { name: emoji } });
    },
    clickMany(message, clicks) {
      send('MESSAGE_REACTION_ADD_MANY', {
        channel_id: CHANNEL, message_id: message.id, guild_id: GUILD,
        reactions: clicks.map(([emoji, id]) => ({ user_id: id, emoji: { name: emoji } })),
      });
    },
    /** Waits for the next log entry, from position `from`, that matches. */
    wait(match, from = 0, ms = 15000) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          waiting.delete(check);
          reject(new Error(`Timed out waiting for ${match}. Last entries: ${log.slice(-5).map((e) => e.type)}`));
        }, ms);
        function check() {
          const index = log.findIndex((entry, i) => i >= from && match(entry));
          if (index < 0) return;
          clearTimeout(timer);
          waiting.delete(check);
          resolve({ ...log[index], index });
        }
        waiting.add(check);
        check();
      });
    },
    close() {
      for (const ws of sockets) ws.terminate();
      wss.close();
      http.close();
      http.closeAllConnections();
    },
  };
}
