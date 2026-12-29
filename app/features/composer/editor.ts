import { CHIP, type Draft, type NewChip } from '@vibeness/sdk/window/internal';

/** What is being typed at the moment after a sign that means something. */
export interface Word {
  sign: '/' | '@';
  text: string;
}

interface Owner {
  onChange(): void;
  /** Only the cursor. */
  onMove(): void;
  onOpenPicture(src: string, name: string): void;
}

const DRAG = 'application/x-vibeness-chip';
const svg = (inner: string) => `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
const ICONS = {
  note: svg('<circle cx="12" cy="12" r="9"/><path d="M22 12h-4M6 12H2M12 6V2M12 22v-4"/>'),
  folder: svg('<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>'),
  file: svg('<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/>'),
};

/**
 * The field with text and chips. What is typed lives in the page itself and not in React: only so the browser can do
 * with it what people expect, from undoing to other languages. `Draft` is the same as a value.
 */
export class Editor {
  /** The browser undoes only what it has done itself, and the chips are ours. */
  private past: Draft[] = [];
  private future: Draft[] = [];
  private now: Draft = { text: '', chips: [] };
  private typedAt = 0;
  private readonly chips = new Map<HTMLElement, NewChip>();
  private readonly ends = new AbortController();
  /** Where the cursor was before a menu or a dialog took it. */
  private last: Range | null = null;
  private dragged: HTMLElement | null = null;

  constructor(readonly field: HTMLElement, private readonly owner: Owner) {
    const { signal } = this.ends;
    field.addEventListener('beforeinput', (e) => {
      if (e.inputType !== 'historyUndo' && e.inputType !== 'historyRedo') return;
      e.preventDefault();
      this.undo(e.inputType === 'historyRedo');
    }, { signal });
    document.addEventListener('selectionchange', () => {
      const now = this.cursor();
      if (!now) return;
      this.last = now;
      this.owner.onMove();
    }, { signal });
  }

  /** The user has typed. */
  changed(): void {
    for (const element of this.chips.keys()) if (!this.field.contains(element) && element !== this.dragged) this.chips.delete(element);
    this.last = this.cursor() ?? this.last;
    this.remember(true);
    this.owner.onChange();
  }

  /** Back to what it was, or forth again. */
  undo(again = false): void {
    const [from, to] = again ? [this.future, this.past] : [this.past, this.future];
    const next = from.pop();
    if (!next) return;
    to.push(this.now);
    this.now = next;
    this.typedAt = 0;
    this.show(next);
    this.focus();
    this.owner.onChange();
  }

  /** What is typed without a pause is one step. */
  private remember(isTyping: boolean): void {
    const next = this.read();
    if (next.text === this.now.text && next.chips.every((c, i) => c === this.now.chips[i])) return void (this.now = next);
    if (!isTyping || Date.now() - this.typedAt > 800) this.past.push(this.now);
    if (this.past.length > 200) this.past.shift();
    this.typedAt = isTyping ? Date.now() : 0;
    this.future = [];
    this.now = next;
  }

  /** How much of the text is before this place. */
  private offsetOf(range: Range): number {
    const before = document.createRange();
    before.selectNodeContents(this.field);
    before.setEnd(range.startContainer, range.startOffset);
    const box = document.createElement('div');
    box.append(before.cloneContents());
    for (const chip of box.querySelectorAll('[data-chip]')) chip.replaceWith(CHIP);
    let length = 0;
    const walk = (node: Node) => {
      if (node instanceof Text) length += node.data.length;
      else if (node instanceof HTMLBRElement) length++;
      else {
        if (node !== box && length > 0) length++;
        node.childNodes.forEach(walk);
      }
    };
    walk(box);
    return length;
  }

  private rangeAt(offset: number): Range {
    let left = offset;
    for (const node of this.field.childNodes) {
      const length = node instanceof Text ? node.data.length : 1;
      if (left <= length && node instanceof Text) {
        const range = document.createRange();
        range.setStart(node, left);
        range.collapse(true);
        return range;
      }
      if (left < length || (left === length && !(node.nextSibling instanceof Text))) {
        const range = document.createRange();
        if (left === 0) range.setStartBefore(node);
        else range.setStartAfter(node);
        range.collapse(true);
        return range;
      }
      left -= length;
    }
    return this.end();
  }

  destroy(): void {
    this.ends.abort();
  }

  /** The selection, if it is in here. */
  private cursor(): Range | null {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0) return null;
    const range = selection.getRangeAt(0);
    return this.field.contains(range.commonAncestorContainer) ? range.cloneRange() : null;
  }

  private end(): Range {
    const range = document.createRange();
    range.selectNodeContents(this.field);
    range.collapse(false);
    return range;
  }

  private place(): Range {
    if (this.last && this.field.contains(this.last.commonAncestorContainer)) return this.last;
    return this.end();
  }

  private putCursor(range: Range): void {
    range.collapse(false);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    this.last = range.cloneRange();
    // A long text may have moved it out of sight.
    const cursor = this.placeOf(range);
    const view = this.field.getBoundingClientRect();
    if (cursor && cursor.bottom > view.bottom) this.field.scrollTop += cursor.bottom - view.bottom + 4;
    else if (cursor && cursor.top < view.top) this.field.scrollTop -= view.top - cursor.top + 4;
  }

  /** Between two elements a cursor has no place of its own; then it is that of what is before it. */
  private placeOf(range: Range): DOMRect | undefined {
    const own = range.getClientRects()[0];
    const before = range.startContainer.childNodes[range.startOffset - 1];
    if (own || !before) return own;
    if (before instanceof HTMLElement) return before.getBoundingClientRect();
    const last = document.createRange();
    last.selectNodeContents(before);
    return [...last.getClientRects()].at(-1);
  }

  focus(): void {
    const range = this.place();
    this.field.focus();
    this.putCursor(range);
  }

  read(): Draft {
    const chips: NewChip[] = [];
    let text = '';
    const walk = (node: Node) => {
      if (node instanceof Text) return void (text += node.data.replaceAll(CHIP, ''));
      if (!(node instanceof HTMLElement)) return;
      const chip = this.chips.get(node);
      if (chip) {
        chips.push(chip);
        text += CHIP;
      } else if (node.tagName === 'BR') text += '\n';
      else {
        // Some browsers begin a new line with an element of its own.
        if (text && !text.endsWith('\n')) text += '\n';
        node.childNodes.forEach(walk);
      }
    };
    this.field.childNodes.forEach(walk);
    // The last line ends with a break that is only there to be seen.
    if (this.field.lastChild instanceof HTMLBRElement) text = text.slice(0, -1);
    return { text, chips, ...(this.last && this.field.contains(this.last.startContainer) && { at: this.offsetOf(this.last) }) };
  }

  write(draft: Draft): void {
    this.show(draft);
    this.past = [];
    this.future = [];
    this.now = draft;
    this.owner.onChange();
  }

  private show({ text, chips, at }: Draft): void {
    this.chips.clear();
    this.field.replaceChildren();
    this.last = null;
    const { fragment } = this.nodesOf(text, chips);
    this.field.append(fragment);
    this.last = at === undefined ? this.end() : this.rangeAt(at);
  }

  private nodesOf(text: string, chips: NewChip[]): { fragment: DocumentFragment; last: Node | null } {
    const fragment = document.createDocumentFragment();
    text.split(CHIP).forEach((piece, i) => {
      if (i > 0 && chips[i - 1]) fragment.append(this.chipOf(chips[i - 1]!));
      if (piece) fragment.append(document.createTextNode(piece));
    });
    return { fragment, last: fragment.lastChild };
  }

  /** Puts text and chips where the cursor is or was, in place of what is selected. */
  insert(text: string, chips: NewChip[] = [], at: Range = this.place()): void {
    const inChip = (at.startContainer instanceof Element ? at.startContainer : at.startContainer.parentElement)?.closest<HTMLElement>('[data-chip]');
    if (inChip) at.setStartAfter(inChip);
    at.deleteContents();
    const { fragment, last } = this.nodesOf(text, chips);
    if (!last) return;
    at.insertNode(fragment);
    at.setStartAfter(last);
    this.field.focus();
    this.putCursor(at);
    this.remember(false);
    this.owner.onChange();
  }

  /** The place under the mouse. */
  placeAt(x: number, y: number): Range {
    const page = document as Document & { caretRangeFromPoint?(x: number, y: number): Range | null };
    const position = document.caretPositionFromPoint?.(x, y);
    let range = page.caretRangeFromPoint?.(x, y) ?? null;
    if (!range && position) {
      range = document.createRange();
      range.setStart(position.offsetNode, position.offset);
    }
    if (!range || !this.field.contains(range.startContainer)) return this.end();
    const chip = (range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement)?.closest<HTMLElement>('[data-chip]');
    if (chip) {
      const { left, width } = chip.getBoundingClientRect();
      if (x < left + width / 2) range.setStartBefore(chip);
      else range.setStartAfter(chip);
    }
    range.collapse(true);
    return range;
  }

  /** The command or the file that is being typed, if the cursor is behind one. */
  word(): (Word & { range: Range }) | null {
    const range = this.cursor();
    if (!range?.collapsed || !(range.startContainer instanceof Text)) return null;
    const before = range.startContainer.data.slice(0, range.startOffset);
    const found = /(?:^|\s)([/@])(\S*)$/.exec(before);
    if (!found) return null;
    const sign = found[1] as Word['sign'];
    // A command is one only at the beginning; elsewhere it is a path or half of something.
    if (sign === '/' && this.read().text.trimStart().indexOf(`/${found[2]}`) !== 0) return null;
    range.setStart(range.startContainer, range.startOffset - found[2]!.length - 1);
    return { sign, text: found[2]!, range };
  }

  /** A chip that is being moved is let go here. Says whether there was one. */
  drop(x: number, y: number): boolean {
    const chip = this.dragged;
    this.dragged = null;
    if (!chip) return false;
    const to = this.placeAt(x, y);
    if (chip.contains(to.startContainer)) return true;
    chip.remove();
    to.insertNode(chip);
    if (!chip.nextSibling) chip.after(' ');
    to.setStartAfter(chip);
    this.field.focus();
    this.putCursor(to);
    this.remember(false);
    this.owner.onChange();
    return true;
  }

  get isMoving(): boolean {
    return this.dragged !== null;
  }

  private chipOf(chip: NewChip): HTMLElement {
    const isPicture = chip.kind === 'file' && chip.type.startsWith('image/');
    const name = chip.kind === 'path' ? `@${chip.path.split('/').at(-1)}` : chip.name;
    const make = <K extends 'span' | 'button' | 'img'>(tag: K, className: string) => Object.assign(document.createElement(tag), { className });

    const element = make('span', `dt-inline-chip${chip.kind === 'path' ? ' dt-inline-mention-chip' : chip.kind === 'file' ? ' dt-inline-file-chip' : ''}`);
    element.contentEditable = 'false';
    element.draggable = true;
    element.dataset.chip = chip.kind;
    element.title = chip.kind === 'path' ? chip.path : chip.kind === 'note' ? chip.text : chip.name;
    if (isPicture) {
      const thumb = make('img', 'dt-inline-file-thumb');
      thumb.src = `data:${chip.type};base64,${chip.data}`;
      thumb.alt = '';
      element.classList.add('dt-image-chip');
      element.addEventListener('click', () => this.owner.onOpenPicture(thumb.src, name));
      element.append(thumb);
    } else {
      const icon = make('span', 'dt-inline-chip-icon');
      icon.innerHTML = chip.kind === 'path' && chip.folder ? ICONS.folder : ICONS[chip.kind === 'note' ? 'note' : 'file'];
      element.append(icon);
    }
    const label = make('span', 'dt-inline-chip-label');
    label.textContent = name;

    const remove = make('button', 'dt-inline-chip-remove');
    remove.type = 'button';
    remove.textContent = '×';
    remove.setAttribute('aria-label', `Remove ${name}`);
    remove.addEventListener('mousedown', (e) => e.preventDefault());
    remove.addEventListener('click', (e) => {
      e.stopPropagation();
      element.remove();
      this.field.focus();
      this.remember(false);
      this.owner.onChange();
    });
    element.append(label, remove);

    element.addEventListener('dragstart', (e) => {
      this.dragged = element;
      element.classList.add('dt-inline-chip-dragging');
      e.dataTransfer!.effectAllowed = 'move';
      e.dataTransfer!.setData(DRAG, name);
    });
    element.addEventListener('dragend', () => {
      this.dragged = null;
      element.classList.remove('dt-inline-chip-dragging');
    });
    this.chips.set(element, chip);
    return element;
  }
}
