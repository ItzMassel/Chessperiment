import OpenAI from 'openai';
import { v4 as uuidv4 } from 'uuid';
import { Job, emitJobEvent, ClientToolResult } from './jobStore';
import { isServerTool, executeServerTool } from './serverTools';
import { getToolsForPage } from './tools';
import { buildSystemPrompt } from './systemPrompt';
import { AIMessage } from './types';

const apiKey = process.env.DEEPSEEK_API_KEY || '';
const isOpenRouter = apiKey.startsWith('sk-or-');
const baseURL = isOpenRouter ? 'https://openrouter.ai/api/v1' : 'https://api.deepseek.com';
const model = isOpenRouter ? 'deepseek/deepseek-v4-flash' : 'deepseek-v4-flash';

// Data protection: what users type into the assistant can contain personal data. It must NOT go
// to api.deepseek.com (DeepSeek's own servers are in China, no EU adequacy decision, no SCCs).
// We use the same model through OpenRouter and pin it to non-Chinese providers that do not
// collect/train on prompts. Direct DeepSeek is only allowed for local development.
const allowDirectDeepSeek =
  process.env.AI_ALLOW_DIRECT_DEEPSEEK === 'true' && process.env.NODE_ENV !== 'production';

// OpenRouter provider slugs (see openrouter.ai/deepseek/deepseek-v4-flash). Override with the
// env var AI_ALLOWED_PROVIDERS (comma separated) if the provider list changes.
const ALLOWED_PROVIDERS = (process.env.AI_ALLOWED_PROVIDERS || 'azure/us,deepinfra,fireworks,parasail')
  .split(',')
  .map(s => s.trim())
  .filter(Boolean);
// Belt and braces: never route to these, even if someone widens the allow-list by mistake.
const BLOCKED_PROVIDERS = ['baidu', 'streamlake', 'siliconflow', 'deepseek'];

// Created on first use so that `next build` doesn't need the API key
let openaiClient: OpenAI | null = null;
const getOpenAI = () => {
  if (!isOpenRouter && !allowDirectDeepSeek) {
    throw new Error(
      'AI assistant is not available: DEEPSEEK_API_KEY must be an OpenRouter key (sk-or-...). ' +
      'Direct calls to api.deepseek.com are blocked for data-protection reasons.'
    );
  }
  return (openaiClient ??= new OpenAI({ baseURL, apiKey }));
};

const TOKEN_BUDGET = 400_000;
// Hard stops for the tool loop, besides the token budget: a model that keeps calling tools
// (or a stuck client) must not keep a job - and its LLM spend - alive indefinitely.
const MAX_ROUNDS = 25;
const MAX_JOB_MS = 20 * 60 * 1000;
const GENERIC_ERROR = 'The AI assistant ran into a problem. Please try again.';
const CLIENT_TOOL_TIMEOUT_MS = 5 * 60 * 1000;

function parseToolArgs(raw: string | object): Record<string, any> {
  if (typeof raw === 'object' && raw !== null) return raw as Record<string, any>;
  try { return JSON.parse(raw as string); } catch { return {}; }
}

export async function runJob(job: Job): Promise<void> {
  try {
    job.status = 'running';
    const startedAt = Date.now();
    let rounds = 0;

    while (true) {
      if (rounds >= MAX_ROUNDS || Date.now() - startedAt >= MAX_JOB_MS) {
        const limitMsg: AIMessage = {
          id: uuidv4(),
          role: 'assistant',
          content: rounds >= MAX_ROUNDS
            ? `⚠️ Stopped after ${MAX_ROUNDS} steps to avoid runaway usage. Send a new message to continue.`
            : `⚠️ Stopped after ${Math.round(MAX_JOB_MS / 60000)} minutes. Send a new message to continue.`,
          timestamp: Date.now(),
        };
        job.chatMessages.push(limitMsg);
        emitJobEvent(job, 'chat_message', limitMsg);
        break;
      }
      rounds++;

      const systemPrompt = buildSystemPrompt(null, job.currentPage);
      const tools = getToolsForPage(job.currentPage);

const openaiMessages = [
    { role: 'system' as const, content: systemPrompt },
    ...job.apiMessages.map((msg) => {
      const hasToolCalls = msg.tool_calls && msg.tool_calls.length > 0;
      const formatted: any = {
        role: msg.role,
        content: hasToolCalls ? null : (msg.content || ''),
      };
      if (msg.tool_calls) {
        formatted.tool_calls = msg.tool_calls.map((tc: any) => ({
          id: tc.id,
          type: tc.type || 'function',
          function: {
            name: tc.function.name,
            arguments: typeof tc.function.arguments === 'object'
              ? JSON.stringify(tc.function.arguments)
              : tc.function.arguments,
          },
        }));
      }
      if (msg.reasoning_content) formatted.reasoning_content = msg.reasoning_content;
      if (msg.tool_call_id) formatted.tool_call_id = msg.tool_call_id;
      return formatted;
    }),
  ];

      const completionOptions: any = { model, messages: openaiMessages, stream: false };
      if (!isOpenRouter && !(tools && tools.length > 0)) {
        completionOptions.thinking = { type: 'enabled' };
        completionOptions.reasoning_effort = 'high';
      }
      if (tools && tools.length > 0) completionOptions.tools = tools;
      if (isOpenRouter) {
        completionOptions.provider = {
          only: ALLOWED_PROVIDERS,
          ignore: BLOCKED_PROVIDERS,
          data_collection: 'deny',
        };
      }

      console.log(`[job:${job.id}] Calling LLM (${job.apiMessages.length} messages so far)`);
      const completion = await getOpenAI().chat.completions.create(completionOptions);

      if (!completion.choices?.length) throw new Error('LLM returned no choices');

      const message = completion.choices[0].message;

      // Token budget
      if (completion.usage) {
        job.cumulativeTokens += completion.usage.total_tokens;
        if (job.cumulativeTokens >= TOKEN_BUDGET) {
          const warningMsg: AIMessage = {
            id: uuidv4(),
            role: 'assistant',
            content: `⚠️ Token budget reached (${job.cumulativeTokens.toLocaleString()} / ${TOKEN_BUDGET.toLocaleString()} tokens). The task stopped to avoid runaway usage. Send a new message to continue.`,
            timestamp: Date.now(),
          };
          job.chatMessages.push(warningMsg);
          emitJobEvent(job, 'chat_message', warningMsg);
          break;
        }
      }

      if (message.tool_calls && message.tool_calls.length > 0) {
        const toolCalls = message.tool_calls.map((tc: any) => ({
          id: tc.id || uuidv4(),
          type: 'function' as const,
          function: { name: tc.function.name, arguments: parseToolArgs(tc.function.arguments) },
        }));

        // Emit assistant turn (for chat UI)
        const assistantMsg: AIMessage = {
          id: uuidv4(),
          role: 'assistant',
          content: message.content || '',
          ...((message as any).reasoning_content ? { reasoning_content: (message as any).reasoning_content } : {}),
          tool_calls: toolCalls,
          timestamp: Date.now(),
        };
        job.chatMessages.push(assistantMsg);
        emitJobEvent(job, 'chat_message', assistantMsg);

        job.apiMessages.push({
          role: 'assistant',
          content: null,
          ...((message as any).reasoning_content ? { reasoning_content: (message as any).reasoning_content } : {}),
          tool_calls: toolCalls,
        });

        const serverToolCalls = toolCalls.filter(tc => isServerTool(tc.function.name, job.isGuest));
        const clientToolCalls = toolCalls.filter(tc => !isServerTool(tc.function.name, job.isGuest));

        const allResults: ClientToolResult[] = [];

        // Execute server-side tools inline
        for (const tc of serverToolCalls) {
          try {
            const result = await executeServerTool(tc.function.name, tc.function.arguments, job);
            allResults.push({ tool_call_id: tc.id, content: result });
            const toolMsg: AIMessage = {
              id: uuidv4(),
              role: 'tool',
              content: result,
              tool_call_id: tc.id,
              timestamp: Date.now(),
            };
            job.chatMessages.push(toolMsg);
            emitJobEvent(job, 'chat_message', toolMsg);
          } catch (e) {
            console.error(`[job:${job.id}] Server tool ${tc.function.name} failed:`, e);
            const errResult = JSON.stringify({ error: 'Tool execution failed' });
            allResults.push({ tool_call_id: tc.id, content: errResult });
            const toolMsg: AIMessage = {
              id: uuidv4(),
              role: 'tool',
              content: errResult,
              tool_call_id: tc.id,
              timestamp: Date.now(),
            };
            job.chatMessages.push(toolMsg);
            emitJobEvent(job, 'chat_message', toolMsg);
          }
        }

        // Request client-side tool execution via SSE
        if (clientToolCalls.length > 0) {
          job.status = 'waiting_for_client';
          job.pendingClientToolCalls = clientToolCalls;

          const clientResults = await new Promise<ClientToolResult[]>((resolve, reject) => {
            const timeout = setTimeout(() => {
              if (job.pendingClientResult) {
                job.pendingClientResult = null;
                job.pendingClientToolCalls = null;
                reject(new Error('Client tool execution timed out after 5 minutes'));
              }
            }, CLIENT_TOOL_TIMEOUT_MS);

            job.pendingClientResult = {
              resolve: (results) => { clearTimeout(timeout); resolve(results); },
              reject: (err) => { clearTimeout(timeout); reject(err); },
            };

            emitJobEvent(job, 'client_tool_calls', { tool_calls: clientToolCalls });
          });

          job.pendingClientToolCalls = null;
          job.status = 'running';

          // Tool result messages are added by the tool-result route handler
          // so they appear in chatMessages before we continue the loop.
          // We still need them in allResults for the API message history.
          allResults.push(...clientResults);
        }

        // Append tool results to API history
        for (const result of allResults) {
          job.apiMessages.push({
            role: 'tool',
            content: result.content,
            tool_call_id: result.tool_call_id,
          });
        }

      } else {
        // Final text response — no tool calls
        const finalMsg: AIMessage = {
          id: uuidv4(),
          role: 'assistant',
          content: message.content || 'Done.',
          ...((message as any).reasoning_content ? { reasoning_content: (message as any).reasoning_content } : {}),
          timestamp: Date.now(),
        };
        job.chatMessages.push(finalMsg);
        emitJobEvent(job, 'chat_message', finalMsg);
        break;
      }
    }
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : String(error);
    console.error(`[job:${job.id}] Error:`, errMsg);
    job.status = 'error';
    // Raw error text stays in the server log; clients only get a generic message.
    job.error = GENERIC_ERROR;
    const errorMsg: AIMessage = {
      id: uuidv4(),
      role: 'assistant',
      content: `Error: ${GENERIC_ERROR}`,
      timestamp: Date.now(),
    };
    job.chatMessages.push(errorMsg);
    emitJobEvent(job, 'chat_message', errorMsg);
    emitJobEvent(job, 'error', { message: GENERIC_ERROR });
    return;
  }

  job.status = 'done';
  emitJobEvent(job, 'done', {});
  console.log(`[job:${job.id}] Done. Total tokens: ${job.cumulativeTokens}`);
}
