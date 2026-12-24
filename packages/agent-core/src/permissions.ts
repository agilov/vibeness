import { randomUUID } from 'node:crypto';
import type { Row } from './connection.ts';

export interface PermissionOption {
  optionId: string;
  name: string;
  kind?: string;
}

export interface PermissionRequest {
  requestId: string;
  toolCallId?: string;
  title: string;
  kind?: string;
  rawInput?: unknown;
  options: PermissionOption[];
}

const text = (value: unknown) => (typeof value === 'string' ? value : undefined);

/** Only what the agent offered; may be empty. */
export function readPermissionOptions(params: Row): PermissionOption[] {
  return (Array.isArray(params.options) ? params.options : [])
    .filter((o): o is Row => Boolean(o && typeof o === 'object'))
    .map((o) => ({
      optionId: String(o.optionId ?? ''),
      name: String(o.name ?? o.optionId ?? 'Allow'),
      kind: text(o.kind),
    }))
    .filter((o) => o.optionId.length > 0);
}

export function describePermission(
  rpcId: string | number,
  toolCall: Row,
  options: PermissionOption[],
): PermissionRequest {
  return {
    requestId: `perm_${rpcId}_${randomUUID().slice(0, 6)}`,
    toolCallId: text(toolCall.toolCallId),
    title: text(toolCall.title)?.trim() ? String(toolCall.title) : text(toolCall.name) ?? 'Permission requested',
    kind: text(toolCall.kind),
    rawInput: toolCall.rawInput ?? toolCall.args,
    options:
      options.length > 0
        ? options
        : [
            { optionId: 'allow_once', name: 'Allow once', kind: 'allow_once' },
            { optionId: 'reject_once', name: 'Deny', kind: 'reject_once' },
          ],
  };
}

/** The option to choose when something is allowed without asking the user. */
export function allowingOption(options: PermissionOption[]): string {
  const option =
    options.find((o) => o.kind === 'allow_always') ??
    options.find((o) => o.kind === 'allow_once') ??
    options.find((o) => /allow|approve/i.test(o.name)) ??
    options[0];
  return option?.optionId || 'allow_once';
}

/** The result to answer `session/request_permission` with. */
export function permissionOutcome(optionId?: string): Row {
  return { outcome: optionId ? { outcome: 'selected', optionId } : { outcome: 'cancelled' } };
}
