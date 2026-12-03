export type PipelinePosition = { sessionId: number; captureId: number };
type Update = Partial<PipelinePosition> & { updateId?: number };

export function position(payload: Update): PipelinePosition | null {
  const sessionId = Number(payload?.sessionId);
  const captureId = Number(
    payload?.updateId && payload.updateId > 0 ? payload.updateId : payload?.captureId,
  );
  return Number.isSafeInteger(sessionId) && Number.isSafeInteger(captureId)
    ? { sessionId, captureId }
    : null;
}

export function shouldAccept(previous: PipelinePosition | null, payload: Update): boolean {
  const next = position(payload);
  return (
    !next ||
    !previous ||
    next.sessionId > previous.sessionId ||
    (next.sessionId === previous.sessionId && next.captureId > previous.captureId)
  );
}
