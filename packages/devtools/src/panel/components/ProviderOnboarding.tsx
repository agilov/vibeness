import { useState } from 'react';
import { ArrowRight, Check, Copy, Terminal, X } from 'lucide-react';
import type { ProviderStatus } from '../../core/types';

interface ProviderOnboardingProps {
  mode: 'picker' | 'setup';
  providers: ProviderStatus[];
  activeProviderId: string;
  onSelectProvider: (providerId: string) => void;
  onClose?: () => void;
}

const HARNESS_TAGLINES: Record<string, string> = {
  claude: 'Anthropic CLI agent via ACP',
  codex: 'OpenAI Codex CLI via ACP',
  agy: 'Google Antigravity local ACP',
};

function CopyCmd({ command }: { command: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    void navigator.clipboard?.writeText(command).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    });
  };

  return (
    <div className="dt-onb-cmd">
      <Terminal size={12} className="dt-onb-cmd-icon" aria-hidden="true" />
      <code className="dt-onb-cmd-code">{command}</code>
      <button
        type="button"
        className="dt-onb-copy-btn"
        onClick={handleCopy}
        aria-label={`Copy ${command}`}
        title="Copy command"
      >
        {copied ? <Check size={12} /> : <Copy size={12} />}
      </button>
    </div>
  );
}

export function ProviderOnboarding({
  mode,
  providers,
  activeProviderId,
  onSelectProvider,
  onClose,
}: ProviderOnboardingProps) {
  const [selectedInstallId, setSelectedInstallId] = useState<string | null>(null);
  const selectable = providers.filter((p) => p.id !== 'mock');
  const list = selectable.length > 0 ? selectable : providers;

  // ── First-run large harness chooser ──
  if (mode === 'picker') {
    return (
      <section className="dt-picker-stage" aria-label="Choose your AI harness">
        <div className="dt-picker-head">
          <h1 className="dt-picker-title">Choose your harness</h1>
          <p className="dt-picker-sub">
            Pick the local CLI agent to power Vibeness Web DevTools.
            <br />
            You can switch anytime.
          </p>
        </div>

        <div className="dt-picker-grid">
          {list.map((p) => (
            <button
              key={p.id}
              type="button"
              className="dt-picker-card"
              data-health={p.health}
              onClick={() => onSelectProvider(p.id)}
            >
              <span className="dt-picker-body">
                <span className="dt-picker-row">
                  <span className="dt-picker-name">{p.name}</span>
                  <span className="dt-picker-badge" data-health={p.health}>
                    <span className="dt-prov-dot" data-health={p.health} aria-hidden="true" />
                    <span>
                      {p.health === 'ready'
                        ? 'Ready'
                        : p.health === 'not_logged_in'
                          ? 'Sign in'
                          : 'Install'}
                    </span>
                  </span>
                </span>
                <span className="dt-picker-desc">
                  {p.health === 'ready' && p.accountLabel
                    ? p.accountLabel
                    : HARNESS_TAGLINES[p.id] || p.subtitle}
                </span>
              </span>
              <ArrowRight size={14} className="dt-picker-arrow" aria-hidden="true" />
            </button>
          ))}
        </div>

        <p className="dt-picker-request">
          Missing your favorite harness?{' '}
          <a
            href="https://github.com/agilov/vibeness/issues/new?title=Add+ACP+harness+support%3A+&labels=enhancement"
            target="_blank"
            rel="noreferrer"
          >
            Request it on GitHub
          </a>
        </p>
      </section>
    );
  }

  // ── Focused install / sign-in setup card for a specific harness ──
  const selected =
    list.find((p) => p.id === activeProviderId) ??
    list.find((p) => p.health !== 'ready') ??
    list[0];
  const readyAlternative = list.find((p) => p.health === 'ready' && p.id !== selected?.id);

  if (!selected) return null;

  const isInstalled = selected.installed;
  const isLoggedIn = selected.loggedIn;

  const heading = isInstalled ? `Sign in to ${selected.name}` : `Install ${selected.name}`;
  const subtitle = isInstalled
    ? `Run this in your terminal to connect ${selected.name}.`
    : `${selected.name} CLI isn’t installed on this machine yet.`;

  const installOptions =
    selected.installOptions && selected.installOptions.length > 0
      ? selected.installOptions
      : selected.installCommand
        ? [{ id: 'default', label: 'CLI', command: selected.installCommand }]
        : [];
  const activeInstall =
    installOptions.find((o) => o.id === selectedInstallId) ?? installOptions[0] ?? null;

  return (
    <section className="dt-onb-card" aria-label="Harness setup">
      <div className="dt-onb-head">
        <div>
          <h2 className="dt-onb-title">{heading}</h2>
          <p className="dt-onb-sub">{subtitle}</p>
        </div>
        {onClose && (
          <button
            type="button"
            className="dt-onb-close"
            onClick={onClose}
            aria-label="Close setup"
            title={readyAlternative ? `Back to ${readyAlternative.name}` : 'Back'}
          >
            <X size={14} />
          </button>
        )}
      </div>

      {/* If CLI is already installed and only login is needed, keep it to a single clean command */}
      {isInstalled && !isLoggedIn ? (
        <div className="dt-onb-single">
          {selected.loginCommand && <CopyCmd command={selected.loginCommand} />}
        </div>
      ) : (
        <ol className="dt-onb-steps">
          <li className="dt-onb-step" data-done={isInstalled}>
            <div className="dt-onb-step-head">
              <span className="dt-onb-step-num" aria-hidden="true">
                {isInstalled ? <Check size={11} /> : '1'}
              </span>
              <span className="dt-onb-step-title">Install CLI</span>
              {!isInstalled && installOptions.length > 1 && (
                <div className="dt-onb-install-pills" role="tablist" aria-label="Install method">
                  {installOptions.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      role="tab"
                      aria-selected={opt.id === activeInstall?.id}
                      className="dt-onb-install-pill"
                      data-active={opt.id === activeInstall?.id}
                      onClick={() => setSelectedInstallId(opt.id)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
            {!isInstalled && activeInstall && <CopyCmd command={activeInstall.command} />}
          </li>

          <li className="dt-onb-step" data-done={isLoggedIn}>
            <div className="dt-onb-step-head">
              <span className="dt-onb-step-num" aria-hidden="true">
                {isLoggedIn ? <Check size={11} /> : '2'}
              </span>
              <span className="dt-onb-step-title">Sign in</span>
            </div>
            {!isLoggedIn && selected.loginCommand && <CopyCmd command={selected.loginCommand} />}
          </li>
        </ol>
      )}

      <div className="dt-onb-waiting" role="status" aria-live="polite">
        <span className="dt-onb-pulse" aria-hidden="true" />
        <span>{isInstalled ? 'Waiting for sign-in…' : 'Waiting for setup…'}</span>
      </div>
    </section>
  );
}
