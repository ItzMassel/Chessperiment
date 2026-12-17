import { NextRequest } from 'next/server';
import { validateJobSecret, subscribeToJob, SSEEvent } from '@/lib/ai/jobStore';
import { requireAuth } from '@/lib/ai/security';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ jobId: string }> }
) {
  const userId = await requireAuth();
  if (!userId) {
    return new Response(JSON.stringify({ error: 'Authentication required' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const { jobId } = await params;
  const secret = request.nextUrl.searchParams.get('secret');
  if (!secret || typeof secret !== 'string' || secret.length < 32) {
    return new Response('Not found', { status: 404 });
  }

  const job = validateJobSecret(jobId, secret);
  if (!job || job.userId !== userId) {
    return new Response('Not found', { status: 404 });
  }

  const afterParam = request.nextUrl.searchParams.get('after');
  const parsedAfter = afterParam !== null ? parseInt(afterParam, 10) : 0;
  const after = Number.isFinite(parsedAfter) && parsedAfter > 0 ? parsedAfter : 0;

  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    start(controller) {
      let unsubscribe: (() => void) | null = null;
      let finished = false;

      // Safe to call before subscribeToJob has returned (events of a finished job are
      // replayed synchronously, before `unsubscribe` exists).
      function finish() {
        if (finished) return;
        finished = true;
        unsubscribe?.();
        try { controller.close(); } catch { /* already closed */ }
      }

      function send(event: SSEEvent) {
        if (finished) return;
        const chunk = `event: ${event.type}\ndata: ${JSON.stringify(event.data)}\n\n`;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          /* controller already closed */
        }
        if (event.type === 'done' || event.type === 'error') finish();
      }

      unsubscribe = subscribeToJob(job, send, after);

      // The replay may already have finished the stream: unsubscribe now that it exists.
      if (finished) {
        unsubscribe();
        return;
      }

      if (job.status === 'done' || job.status === 'error') {
        finish();
        return;
      }

      request.signal.addEventListener('abort', finish);
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}
