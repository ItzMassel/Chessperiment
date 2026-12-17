import { NextRequest, NextResponse } from 'next/server';
import { createJob, countActiveJobsForUser } from '@/lib/ai/jobStore';
import { runJob } from '@/lib/ai/jobRunner';
import { requireAuth, checkRateLimit, checkUserQuota } from '@/lib/ai/security';
import { sanitizeClientMessages, MessageValidationError, MAX_MESSAGE_CHARS } from '@/lib/ai/sanitizeMessages';

const MAX_JOBS_PER_HOUR = 60;
const MAX_CONCURRENT_JOBS = 2;
const MAX_CHAT_MESSAGES = 200;

export async function POST(request: NextRequest) {
  try {
    const userId = await requireAuth();
    if (!userId) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }

    if (!checkRateLimit(request, 15, 60 * 1000, userId)) {
      return NextResponse.json({ error: 'Too many requests. Please wait a moment.' }, { status: 429 });
    }

    if (!checkUserQuota(userId, MAX_JOBS_PER_HOUR, 60 * 60 * 1000) || countActiveJobsForUser(userId) >= MAX_CONCURRENT_JOBS) {
      return NextResponse.json({ error: 'Too many requests. Please wait a moment.' }, { status: 429 });
    }

    const body = await request.json();
    const { messages, projectId, currentPage } = body;

    // Chat content goes to an external AI provider -> only with the user's explicit opt-in.
    if (body.aiConsent !== true) {
      return NextResponse.json({ error: 'AI consent required' }, { status: 403 });
    }

    if (!messages || !Array.isArray(messages)) {
      return NextResponse.json({ error: 'messages array is required' }, { status: 400 });
    }
    if (!projectId) {
      return NextResponse.json({ error: 'projectId is required' }, { status: 400 });
    }

    const isGuest = String(projectId).startsWith('guest-');

    let apiMessages;
    try {
      // Only user/assistant text is accepted from the client (no system/developer/tool roles).
      apiMessages = sanitizeClientMessages(messages);
    } catch (e) {
      if (e instanceof MessageValidationError) {
        return NextResponse.json({ error: 'Invalid or too large conversation' }, { status: 400 });
      }
      throw e;
    }

    // chatMessages are only echoed back to the same user for display; still bound them.
    const chatMessages = (Array.isArray(body.chatMessages) ? body.chatMessages : [])
      .slice(-MAX_CHAT_MESSAGES)
      .filter((m: any) => m && ['user', 'assistant', 'tool'].includes(m.role))
      .map((m: any) => ({
        id: String(m.id ?? '').slice(0, 100),
        role: m.role,
        content: String(m.content || '').slice(0, MAX_MESSAGE_CHARS),
        timestamp: Number(m.timestamp) || Date.now(),
        ...(typeof m.reasoning_content === 'string' ? { reasoning_content: m.reasoning_content.slice(0, MAX_MESSAGE_CHARS) } : {}),
        ...(Array.isArray(m.tool_calls) ? { tool_calls: m.tool_calls } : {}),
        ...(typeof m.tool_call_id === 'string' ? { tool_call_id: m.tool_call_id.slice(0, 200) } : {}),
      }));

    const job = createJob({
      projectId,
      userId,
      isGuest,
      currentPage: currentPage || 'project-overview',
      initialApiMessages: apiMessages,
      initialChatMessages: chatMessages,
    });

    void runJob(job);

    return NextResponse.json({ jobId: job.id, secret: job.secret });
  } catch (error) {
    console.error('POST /api/ai/job error:', error);
    return NextResponse.json({ error: 'Something went wrong. Please try again.' }, { status: 500 });
  }
}
