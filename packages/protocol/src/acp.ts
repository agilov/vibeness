/** The part of ACP shared by the desktop and the standalone Web DevTools bundle. */
type Row = Record<string, unknown>;
const rows = (value: unknown): Row[] =>
  Array.isArray(value) ? value.filter((x) => x && typeof x === 'object') : [];
const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';

/** Select options can be grouped by the adapter. */
function choices(option: Row) {
  return rows(option.options)
    .flatMap((o) => Array.isArray(o.options) ? rows(o.options) : [o])
    .filter((o) => text(o.value))
    .map((o) => ({ id: text(o.value), name: text(o.name) || text(o.value) }));
}

export function readModels(session: Row) {
  const legacy = session.models as Row | undefined;
  const models = rows(legacy?.availableModels)
    .filter((m) => text(m.modelId) && text(m.name))
    .map((m) => ({ modelId: text(m.modelId), name: text(m.name), description: text(m.description) }));
  // Codex advertises both. Its legacy IDs include the effort so use that API consistently.
  if (models.length) {
    return { models, current: text(legacy?.currentModelId) || null, configId: null };
  }
  const option = rows(session.configOptions).find((c) => c.category === 'model' || c.id === 'model');
  if (!option) return null;
  const options = choices(option);
  if (!options.length) return null;
  return {
    models: options.map(({ id, name }) => ({ modelId: id, name })),
    current: text(option.currentValue) || null,
    configId: text(option.id) || 'model',
  };
}

export function readEffort(options: unknown) {
  const option = rows(options).find((c) =>
    /^(thought_level|reasoning_effort|effort)$/i.test(text(c.category)) ||
    /^(thought_level|reasoning_effort|effort|thinking_level|effort_level)$/i.test(text(c.id)),
  );
  if (!option) return null;
  const parsed = choices(option);
  if (!parsed.length) return null;
  return { configId: text(option.id) || 'effort', current: text(option.currentValue) || parsed[0].id, options: parsed };
}

export function modelRequest(sessionId: string, modelId: string, configId: string | null) {
  return configId
    ? { method: 'session/set_config_option', params: { sessionId, configId, value: modelId } }
    : { method: 'session/set_model', params: { sessionId, modelId } };
}

// Wait for the temporary session only. A stalled adapter must not block the active chat.
export async function probeModels(start: () => Promise<string>, dispose: () => void) {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      start(),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error('Timed out refreshing models.')), 15_000);
      }),
    ]);
  } finally {
    clearTimeout(timeout);
    dispose();
  }
}

export function limitKind(message: string) {
  if (/context[_ -]?(length|window|limit)|too many tokens|prompt is too long|max[_ -]?tokens/i.test(message)) return 'context';
  if (/\b429\b|rate[_ -]?limit|quota|limit reached|usage[_ -]?limit|too many requests|out of credits|insufficient credits/i.test(message)) return 'limit';
  return undefined;
}

/** Keep the provider's diagnostic, including reset times, without dumping arbitrary RPC data. */
export function rpcError(error: { code?: number; message?: string; data?: unknown }) {
  const data = error.data as Row | undefined;
  const detail = text(data) || text(data?.message) || text(data?.error) ||
    text((data?.error as Row | undefined)?.message) || text(data?.details);
  const message = text(error.message) || 'ACP error';
  const full = detail && !message.includes(detail) ? message + ' — ' + detail : message;
  return error.code === 429 ? '429 ' + full : full;
}

export function checkPromptResult(result: Row) {
  switch (result.stopReason) {
    case 'max_tokens': throw new Error('Output token limit reached. Ask the agent to continue.');
    case 'max_turn_requests': throw new Error('Turn request limit reached. Ask the agent to continue.');
    case 'context_window_exceeded': throw new Error('Context window full. Compact the conversation or start a new chat.');
    case 'rate_limit':
    case 'usage_limit': throw new Error(text(result.message) || 'Usage limit reached.');
    case 'refusal': throw new Error(text(result.message) || 'The agent declined the request.');
  }
}

export function withVibe<T extends { name: string }>(commands: T[]) {
  return [
    { name: 'vibe', description: 'Change Vibeness settings, add a harness, plugin or tool.', inputHint: '<describe the change>' },
    ...commands.filter((c) => c.name !== 'vibe' && c.name !== 'vibeness-create'),
  ];
}

export function expandVibe(input: string, target: 'desktop' | 'devtools') {
  const match = /^\s*\/vibe(?:\s+|$)/i.exec(input);
  if (!match) return input;
  const request = input.slice(match[0].length).trim();
  const scope = target === 'desktop'
    ? 'Vibeness. For project tools use .vibeness/tools/. For harnesses check apps/desktop/src/custom/harnesses/ and apps/desktop/src/server/harnesses/.'
    : 'Vibeness Web DevTools. For panel tools check web_devtools_list and use .vibeness/devtools/local/.';
  return 'Customize ' + scope + ' Check existing settings and extensions first. Make only the requested change.\n\n' +
    (request || 'Ask which setting, harness, plugin or tool the user wants to change.');
}
