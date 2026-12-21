import { handleApiError } from '@/lib/api/error-handler';
import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth/middleware';
import {
  startResponder,
  stopResponder,
  getResponderStatus,
  approvePendingReply,
  rejectPendingReply,
  readAiStats,
  setConversationUnlimited,
  liftHourlyLimit,
} from '@/lib/messaging/responder';
import { readJsonBody } from '@/lib/api/request-body';

/**
 * GET: Get responder status + pending replies.
 */
export async function GET(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }

    const status = await getResponderStatus(user.workspace);
    const aiStats = readAiStats(user.workspace);
    return NextResponse.json({
      ...status,
      aiAdGen: { adGenerations: aiStats.adGenerations, adImageAnalyses: aiStats.adImageAnalyses },
    });
  } catch (error) {
    return handleApiError(error);
  }
}

/**
 * POST: Control the responder (start/stop/approve/reject).
 */
export async function POST(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }

    const body = await readJsonBody(request);
    const action = body.action as string;

    switch (action) {
      case 'start': {
        const mode = (body.mode as 'auto' | 'review') || 'review';
        startResponder(user.workspace, mode);
        return NextResponse.json({ message: `Responder gestartet (${mode})` });
      }
      case 'stop':
        stopResponder(user.workspace);
        return NextResponse.json({ message: 'Responder gestoppt' });
      case 'approve': {
        const convId = body.conversationId as string;
        const edited = body.editedMessage as string | undefined;
        if (!convId) {
          return NextResponse.json({ detail: 'conversationId erforderlich' }, { status: 400 });
        }
        await approvePendingReply(user.workspace, convId, edited);
        return NextResponse.json({ message: 'Antwort gesendet' });
      }
      case 'reject': {
        const convId = body.conversationId as string;
        if (!convId) {
          return NextResponse.json({ detail: 'conversationId erforderlich' }, { status: 400 });
        }
        rejectPendingReply(user.workspace, convId);
        return NextResponse.json({ message: 'Antwort verworfen' });
      }
      case 'set_unlimited': {
        // Lift or restore the per-conversation auto-reply limit (persisted per workspace).
        const convId = body.conversationId;
        if (typeof convId !== 'string' || !convId || typeof body.unlimited !== 'boolean') {
          return NextResponse.json({ detail: 'conversationId und unlimited erforderlich' }, { status: 400 });
        }
        await setConversationUnlimited(user.workspace, convId, body.unlimited);
        return NextResponse.json({ message: body.unlimited ? 'Limit aufgehoben' : 'Limit wieder aktiv' });
      }
      case 'lift_hourly_limit': {
        // "Limit aufheben" in the inbox banner (no responder restart: that would drop the suggestions).
        liftHourlyLimit(user.workspace);
        return NextResponse.json({ message: 'Stundenlimit aufgehoben' });
      }
      default:
        return NextResponse.json({ detail: `Unbekannte Aktion: ${action}` }, { status: 400 });
    }
  } catch (error) {
    return handleApiError(error);
  }
}
