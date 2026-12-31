import { feature, PromptContext } from '@vibeness/sdk/internal';

const DRAWS = 'The user reads this in a window that draws more than plain Markdown, where it helps: ```mermaid blocks as diagrams, $…$ and $$…$$ as formulas, ```svg blocks as pictures. A ```html block can be opened there as a small page, with scripts inside of it and nothing loaded from elsewhere.';

export default feature((v) => {
  /** Once in a chat, or they would not think of it: in a terminal, all that is only text. */
  v.add(PromptContext, ({ messages, from, isGuest, aside }, _message, { isTyped }) =>
    !isTyped || from || isGuest || aside !== null || v.settings().get().tells === false || messages.some((m) => m.context?.some((c) => c.feature === v.id)) ? null : DRAWS, { name: 'draws', order: 100 });
});
