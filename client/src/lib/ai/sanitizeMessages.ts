import { ApiMessage } from './jobStore';

export const MAX_MESSAGES = 60;
export const MAX_MESSAGE_CHARS = 20_000;
export const MAX_TOTAL_CHARS = 120_000;

export class MessageValidationError extends Error {}

/**
 * Clients may only supply plain user/assistant turns. system/developer/tool roles (and
 * tool_calls / tool_call_id / reasoning_content) are dropped so that a client cannot
 * inject instructions or forge tool results. Prior tool round-trips are therefore not
 * replayed to the model; only the user/assistant text is kept.
 * Throws MessageValidationError if the input is over the size limits.
 */
export function sanitizeClientMessages(input: unknown): ApiMessage[] {
  if (!Array.isArray(input)) throw new MessageValidationError('messages array is required');
  if (input.length > MAX_MESSAGES * 4) throw new MessageValidationError('Too many messages');

  const out: ApiMessage[] = [];
  let total = 0;
  for (const m of input) {
    if (!m || typeof m !== 'object') continue;
    const role = (m as any).role;
    if (role !== 'user' && role !== 'assistant') continue;
    const content = (m as any).content;
    if (typeof content !== 'string' || content.trim() === '') continue;
    if (content.length > MAX_MESSAGE_CHARS) throw new MessageValidationError('Message too long');
    total += content.length;
    out.push({ role, content });
  }
  // Keep only the most recent turns
  const recent = out.slice(-MAX_MESSAGES);
  if (total > MAX_TOTAL_CHARS) throw new MessageValidationError('Conversation too long');
  if (recent.length === 0 || recent[recent.length - 1].role !== 'user') {
    throw new MessageValidationError('Last message must come from the user');
  }
  return recent;
}
