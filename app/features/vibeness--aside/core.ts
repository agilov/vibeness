import { feature, PromptContext } from '@vibeness/sdk/internal';

const RULES = `This is a question on the side of the conversation. The work goes on without you, in the conversation itself.
Answer the question from what you know, and read files if you need to. Do not go on with the work, and do not change anything.`;

export default feature((v) => {
  // Once: the agent remembers it.
  v.add(PromptContext, (chat) => {
    const own = chat as typeof chat & { aside?: string | null; isGuest?: boolean; messages: Array<{ context?: Array<{ feature: string }> }> };
    return own.aside && !own.isGuest && !own.messages.some((m) => m.context?.some((c) => c.feature === v.id)) ? RULES : null;
  });
});
