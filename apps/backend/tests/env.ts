// Import first: config.ts validates the environment when it is loaded.
Object.assign(process.env, {
  DISCORD_TOKEN: 'test', DISCORD_CLIENT_ID: 'test', DISCORD_CLIENT_SECRET: 'test',
  DISCORD_REDIRECT_URI: 'http://localhost/callback', COOKIE_SECRET: 'test-secret-0123456789',
  DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgresql://unused:unused@127.0.0.1:1/unused',
  PORT: '4321', BACKEND_PORT: '3001'
});

// discordGuilds.ts captures fetch when it is loaded, so replace it here.
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: string, init?: RequestInit) => String(url).startsWith('https://discord.com/')
  ? Response.json([{ id: '1', name: 'Server', permissions: '8' }])
  : realFetch(url, init)) as typeof fetch;
