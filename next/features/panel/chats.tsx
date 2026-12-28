import { Button, Input } from '@vibeness/ui';
import { Check, ChevronDown, MoreHorizontal, Pencil, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ChatAction, hostOf, useLive, usePopover, type ChatSummary, type WindowApi } from '@vibeness/sdk/window/internal';

const WORDS = { working: 'Working…', asks: 'Needs your answer', failed: 'Failed', broken: 'Cannot be read', idle: '' };
const ago = (at: number): string => {
  const minutes = Math.floor((Date.now() - at) / 60_000);
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h ago`;
  return new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
};

interface Props {
  v: WindowApi;
  chats: ChatSummary[];
  open: string | null;
  onOpen(chat: string): void;
  onRename(chat: string, title: string): void;
  onRemove(chat: ChatSummary): void;
}

/** The title of the chat, and behind it all chats of the project. */
export function Chats({ v, chats, open, onOpen, onRename, onRemove }: Props) {
  const { ref, isOpen, setOpen, close } = usePopover();
  /** The chat whose menu is open, and what is being done there. */
  const [at, setAt] = useState<{ chat: string; what: 'menu' | 'rename' | 'remove' } | null>(null);
  const actions = [...useLive(v.read(ChatAction)).values()];
  const client = useLive(v.client);
  useEffect(() => setAt(null), [isOpen]);
  const now = chats.find((c) => c.id === open);
  if (chats.length === 0) return <span className="pan-title">Vibeness</span>;
  const waits = chats.some((c) => c.id !== open && c.status === 'asks');
  // Those of the owner can only be read here.
  const isMine = (chat: ChatSummary) => client.kind === 'owner' || client.answers === true || chat.from !== null;
  const rename = (chat: string, title: string) => {
    setAt(null);
    if (title.trim() && title.trim() !== chats.find((c) => c.id === chat)?.title) onRename(chat, title.trim());
  };

  const row = (chat: ChatSummary) => {
    const menu = at?.chat === chat.id ? at.what : null;
    const own = actions.filter((a) => a.value.isFor(chat));
    const words = WORDS[chat.status];
    if (menu === 'rename')
      return (
        <form onSubmit={(e) => { e.preventDefault(); rename(chat.id, String(new FormData(e.currentTarget).get('title'))); }}>
          <Input name="title" aria-label="Name of the chat" defaultValue={chat.title} maxLength={200} autoFocus onFocus={(e) => e.target.select()} onBlur={(e) => rename(chat.id, e.target.value)} />
        </form>
      );
    return (
      <>
        <div className="pan-row" data-open={chat.id === open}>
          <button type="button" role="menuitemradio" aria-checked={chat.id === open} onClick={() => { close(); onOpen(chat.id); }}>
            <i data-status={chat.status}>{chat.id === open && chat.status === 'idle' && <Check size={12} />}</i>
            <span><b title={chat.title}>{chat.title}</b><small>{words && `${words} · `}{ago(chat.at)}</small></span>
          </button>
          {(isMine(chat) || own.length > 0) && !hostOf(chat.id) && (
            <button type="button" className="pan-icon" aria-label={`More for ${chat.title}`} aria-expanded={menu !== null} onClick={() => setAt(menu ? null : { chat: chat.id, what: 'menu' })}><MoreHorizontal size={14} /></button>
          )}
        </div>
        {menu === 'menu' && (
          <div className="pan-more" role="group" aria-label={chat.title}>
            {isMine(chat) && <button type="button" role="menuitem" onClick={() => setAt({ chat: chat.id, what: 'rename' })}><Pencil size={13} /> Rename</button>}
            {own.map(({ key, value: { title, about, icon: Icon, run } }) => <button key={key} type="button" role="menuitem" title={about} onClick={() => { close(); run(chat.id); }}><Icon size={13} /> {title}</button>)}
            {isMine(chat) && <button type="button" role="menuitem" data-danger onClick={() => setAt({ chat: chat.id, what: 'remove' })}><Trash2 size={13} /> Remove</button>}
          </div>
        )}
        {menu === 'remove' && (
          <div className="pan-sure" role="alertdialog" aria-label={`Remove ${chat.title}?`}>
            <p>Remove this chat? {chat.status === 'working' || chat.status === 'asks' ? 'Its agent is stopped.' : ''}</p>
            <Button size="sm" variant="ghost" onClick={() => setAt(null)}>Keep</Button>
            <Button size="sm" variant="destructive" autoFocus onClick={() => { close(); onRemove(chat); }}>Remove</Button>
          </div>
        )}
      </>
    );
  };

  return (
    <div className="pan-chats" ref={ref}>
      <button type="button" className="pan-title" aria-expanded={isOpen} aria-label={`Chats: ${now?.title ?? 'New chat'}`} title={now?.title} onClick={() => setOpen(!isOpen)}>
        <span>{now?.title ?? 'New chat'}</span><ChevronDown size={12} />{waits && <i className="pan-waits" title="Another chat needs your answer" />}
      </button>
      {isOpen && (
        <div className="pan-menu pan-list" role="menu" aria-label="Chats">
          <h2>Chats</h2>
          <ul>{chats.map((chat) => <li key={chat.id}>{row(chat)}</li>)}</ul>
        </div>
      )}
    </div>
  );
}
