const { RELEASE, DEVTOOLS_HOME, CACHE = DEVTOOLS_HOME, PORT, AGENT_FILE } = process.env;
const { vibeness } = await import(`${RELEASE}/devtools/vite.js`);

export default {
  clearScreen: false,
  cacheDir: `${CACHE}/vite`,
  server: { host: '127.0.0.1', port: Number(PORT), strictPort: true },
  plugins: [vibeness({ home: DEVTOOLS_HOME, ...(AGENT_FILE && { agent: { command: 'node', args: [AGENT_FILE, '--offers', 'config'], careful: { mode: 'ask' } } }) })],
};
