import { ShieldAlert } from 'lucide-react';
import type { PendingPermission } from '../../server/types';

interface PermissionCardProps {
  permission: PendingPermission;
  /** Who asks, if it is not the agent of the chat. */
  from?: string;
  onRespond: (requestId: string, optionId?: string, cancelled?: boolean) => void;
}

function formatInput(input: unknown): string {
  if (input === undefined || input === null) return '';
  if (typeof input === 'string') return input;
  try {
    return JSON.stringify(input, null, 2);
  } catch {
    return String(input);
  }
}

export function PermissionCard({ permission, from, onRespond }: PermissionCardProps) {
  const inputText = formatInput(permission.rawInput);

  return (
    <div className="dt-perm-card" role="region" aria-label="Permission request">
      <div className="dt-perm-header">
        <ShieldAlert size={15} className="dt-perm-icon" />
        <span className="dt-perm-title">
          {from && `${from} · `}
          {permission.title}
        </span>
        {permission.kind && <span className="dt-perm-kind">{permission.kind}</span>}
      </div>

      {inputText && (
        <pre className="dt-perm-pre">
          <code>{inputText}</code>
        </pre>
      )}

      <div className="dt-perm-actions">
        {permission.options.map((opt) => {
          const isAllow =
            opt.kind === 'allow_once' ||
            opt.kind === 'allow_always' ||
            /allow|approve/i.test(opt.name);
          const isReject =
            opt.kind === 'reject_once' ||
            opt.kind === 'reject_always' ||
            /deny|reject|cancel/i.test(opt.name);
          return (
            <button
              key={opt.optionId}
              type="button"
              className="dt-perm-btn"
              data-variant={isAllow ? 'allow' : isReject ? 'reject' : 'neutral'}
              onClick={() => onRespond(permission.requestId, opt.optionId, false)}
            >
              {opt.name}
            </button>
          );
        })}
      </div>
    </div>
  );
}
