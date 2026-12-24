import { expect, test } from 'bun:test';
import { checkPromptResult, expandVibe, limitKind, modelRequest, readEffort, readModels, rpcError, withVibe } from './acp';

test('Codex variant IDs stay paired with the legacy API even with a bare model selector', () => {
  const offer = readModels({
    models: { currentModelId: 'a-high', availableModels: [{ modelId: 'a-high', name: 'A (High)' }] },
    configOptions: [{ id: 'model', options: [{ value: 'a', name: 'A' }] }],
  })!;
  expect(offer.models[0].modelId).toBe('a-high');
  expect(modelRequest('s', offer.current!, offer.configId)).toEqual({
    method: 'session/set_model', params: { sessionId: 's', modelId: 'a-high' },
  });
});

test('grouped choices, nonstandard selector ID and effort without a legacy list', () => {
  const configOptions = [
    { category: 'model', id: 'engine', currentValue: 'a', options: [{ group: 'main', options: [{ value: 'a' }] }] },
    { id: 'reasoning_effort', options: [{ value: 'high' }] },
  ];
  const offer = readModels({ models: { availableModels: [null] }, configOptions })!;
  expect(offer.models).toEqual([{ modelId: 'a', name: 'a' }]);
  expect(modelRequest('s', 'a', offer.configId).params).toEqual({ sessionId: 's', configId: 'engine', value: 'a' });
  expect(readEffort(configOptions)?.current).toBe('high');
  expect(readModels({})).toBeNull();
});

test('a stopped turn and nested RPC errors retain the useful diagnostic', () => {
  expect(() => checkPromptResult({ stopReason: 'max_tokens' })).toThrow('token limit');
  expect(() => checkPromptResult({ stopReason: 'end_turn' })).not.toThrow();
  const error = rpcError({ message: 'Internal error', data: { message: 'Usage limit reached. Retry at 12:30.' } });
  expect(limitKind(error)).toBe('limit');
  expect(error).toContain('12:30');
  expect(limitKind('context_window_exceeded')).toBe('context');
});

test('one /vibe even when restoring old commands, with separate destinations for tools', () => {
  expect(withVibe([{ name: 'vibeness-create' }, { name: 'vibe' }]).map(c => c.name)).toEqual(['vibe']);
  expect(expandVibe('/vibe add tool', 'desktop')).toContain('.vibeness/tools/');
  expect(expandVibe('/vibe add tool', 'devtools')).toContain('.vibeness/devtools/local/');
  expect(expandVibe('/vibe-mode', 'desktop')).toBe('/vibe-mode');
});
