#!/usr/bin/env node
// Editorial controls from the command line. Talks to the running server with
// ADMIN_TOKEN, so the server stays the only writer of its data files.
//
//   ADMIN_TOKEN=... npm run editor -- <command> [args]
//
// Commands:
//   stories                         list stories with ids
//   correct <storyId> <text...>     publish a correction
//   lift <storyId> <correctionId>   lift a correction
//   remove <storyId> | restore <storyId>
//   sources | block <sourceId> | unblock <sourceId>
//   invites | invite <label...> | revoke <inviteId>
//   costs | ingest
const base = (process.env.AINA_URL || `http://127.0.0.1:${process.env.PORT || 3000}`).replace(/\/+$/, '');
const token = process.env.ADMIN_TOKEN;
const [cmd, ...args] = process.argv.slice(2);

async function call(path, method = 'GET', body) {
  const res = await fetch(base + path, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

const need = (n, usage) => {
  if (args.length < n) throw new Error(`usage: ${usage}`);
};

const commands = {
  async stories() {
    const r = await call('/api/admin/stories');
    for (const s of r.stories) console.log(`${s.id}  ${s.removed ? '[removed] ' : ''}${s.label.padEnd(18)} ${s.headline}`);
  },
  async correct() {
    need(2, 'correct <storyId> <text>');
    console.log(await call(`/api/admin/stories/${args[0]}/correct`, 'POST', { text: args.slice(1).join(' ') }));
  },
  async lift() {
    need(2, 'lift <storyId> <correctionId>');
    console.log(await call(`/api/admin/stories/${args[0]}/corrections/${args[1]}/lift`, 'POST', {}));
  },
  async remove() { need(1, 'remove <storyId>'); console.log(await call(`/api/admin/stories/${args[0]}/remove`, 'POST', {})); },
  async restore() { need(1, 'restore <storyId>'); console.log(await call(`/api/admin/stories/${args[0]}/restore`, 'POST', {})); },
  async sources() {
    const r = await call('/api/admin/sources');
    for (const s of r.sources) console.log(`${s.id.padEnd(18)} ${!s.enabled || !s.licensed ? 'off' : s.blocked ? 'removed' : 'on'}  ${s.name}`);
  },
  async block() { need(1, 'block <sourceId>'); console.log(await call(`/api/admin/sources/${args[0]}/block`, 'POST', {})); },
  async unblock() { need(1, 'unblock <sourceId>'); console.log(await call(`/api/admin/sources/${args[0]}/unblock`, 'POST', {})); },
  async invites() {
    const r = await call('/api/admin/invites');
    for (const i of r.invites) console.log(`${i.id}  ${i.revokedAt ? 'revoked' : 'active '}  last opened ${i.lastOpened || 'never'}  ${i.label}`);
  },
  async invite() {
    const r = await call('/api/admin/invites', 'POST', { label: args.join(' ') });
    console.log(`Invite for ${r.label}: ${r.code}\n(shown once; only a hash is kept)`);
  },
  async revoke() { need(1, 'revoke <inviteId>'); console.log(await call(`/api/admin/invites/${args[0]}/revoke`, 'POST', {})); },
  async costs() { console.log(JSON.stringify(await call('/api/admin/costs'), null, 2)); },
  async ingest() { console.log(await call('/api/admin/ingest', 'POST', {})); },
};

async function main() {
  if (!token) throw new Error('Set ADMIN_TOKEN to the server’s editor token.');
  const fn = commands[cmd];
  if (!fn) throw new Error(`commands: ${Object.keys(commands).join(', ')}`);
  await fn();
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
