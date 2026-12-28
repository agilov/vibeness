import { Gauge } from 'lucide-react';
import { Button, Progress } from '@vibeness/ui';
import { Banner, ChatMark, feature, ToolLook, useLive, type ToolCall } from '@vibeness/sdk/window';
import { dayOf, limitsOf, ofChat, ofDay, share, short, type All, type Report } from './count.ts';
import './look.css';

export default feature((v) => {
  const spent = v.live<All>('spent');
  /** What the user has seen already: the chat and the limit, or the day. */
  const seen = v.kept<string[]>('seen', []);

  v.add(Banner, () => {
    const id = useLive(v.app.chat);
    const all = useLive(spent) ?? {};
    const limits = limitsOf(useLive(v.settings));
    const hidden = useLive(seen);
    if (!id) return null;
    const today = dayOf(Date.now());
    const { messages } = ofChat(all, id);
    const { tokens } = ofDay(all, today);
    const warnings = [
      share(messages, limits.chatMessages) >= 1 && { key: `${id} ${limits.chatMessages}`, text: `This chat has ${messages} messages, and your limit is ${limits.chatMessages}. A new chat costs less.` },
      share(tokens, limits.dayTokens) >= 1 && { key: `${today} ${limits.dayTokens}`, text: `Today took about ${short(tokens)} tokens, and your limit is ${short(limits.dayTokens)}.` },
    ].filter((w) => w !== false).filter((w) => !hidden.includes(w.key));
    if (warnings.length === 0) return null;
    return (
      <div className="obu-banner" role="status" aria-label="Budget">
        <Gauge size={14} />
        <span>{warnings.map((w) => w.text).join(' ')} <small>The limits are in Settings, Features, Budget.</small></span>
        <Button size="sm" variant="ghost" onClick={() => seen.set([...hidden, ...warnings.map((w) => w.key)].slice(-50))}>Hide</Button>
      </div>
    );
  });

  v.add(ChatMark, ({ chat }) => {
    const all = useLive(spent) ?? {};
    const { chatMessages } = limitsOf(useLive(v.settings));
    const { messages } = ofChat(all, chat.id);
    const part = share(messages, chatMessages);
    if (part < 0.8) return null;
    const about = `${messages} of ${chatMessages} messages`;
    return <span className="obu-mark" data-over={part >= 1} role="img" aria-label={about} title={about}><Gauge size={12} /></span>;
  });

  const isOurs = ({ name, title }: ToolCall) => [name, title].some((text) => text?.includes('octocat--budget_spent'));
  function Body({ call }: { call: ToolCall }) {
    let report: Report;
    try {
      report = JSON.parse(call.output ?? '');
    } catch {
      return <p className="obu-look">{call.output ?? 'Counting…'}</p>;
    }
    const rows = [
      { name: 'This chat', now: report.chat.messages, limit: report.limits.chatMessages, unit: 'messages' },
      { name: 'Today', now: report.today.tokens, limit: report.limits.dayTokens, unit: 'tokens, about' },
    ];
    return (
      <div className="obu-look">
        {rows.map(({ name, now, limit, unit }) => (
          <div key={name}>
            {limit === 0 && `${name} `}<b>{short(now)}{limit > 0 && ` of ${short(limit)}`}</b> <small>{unit}</small>
            {limit > 0 && <Progress value={Math.min(100, Math.round(share(now, limit) * 100))} label={name} />}
          </div>
        ))}
      </div>
    );
  }
  v.add(ToolLook, { match: isOurs, label: () => 'Looking at the budget', Body });
});
