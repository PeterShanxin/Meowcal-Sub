import type { LanguagePair } from "./languages";
import type { ListenerGroup } from "./listener-group";
import type { SessionRecognition, UiSnapshot } from "./contracts";
import { recordTranslation } from "./feature-tour-state";

type Publish = (patch: Partial<UiSnapshot>) => void;
type ReaderEvent = LanguagePair & { sessionId: number; recognition?: SessionRecognition };
type Position = { sessionId: number; captureId: number };

/** Keeps Home errors current without publishing ordinary subtitle activity. */
export class SessionStatusController {
  private latest: Position = { sessionId: 0, captureId: -1 };
  private retiredSession = 0;
  private readerGeneration = 0;
  private captureError: string | null = null;

  constructor(
    private readonly listeners: ListenerGroup,
    private readonly publish: Publish,
    private readonly current: () => UiSnapshot,
    private readonly onExit: () => void,
  ) {}

  /** Subscribe before Home reads settings so a change during initialization wins. */
  async listenPair(onCommit: (saved: boolean) => void) {
    let latest: LanguagePair | undefined;
    let session = 0;
    const unlisten = await window.TauriBridge.event.listen(
      "session-languages-changed",
      ({ payload }) => {
        const { sessionId, sourceLanguage, targetLanguage, recognition, saved } =
          payload as ReaderEvent & { saved?: boolean };
        if (sessionId <= Math.max(session, this.retiredSession, this.readerGeneration - 1)) return;
        this.readerGeneration = sessionId;
        session = sessionId;
        latest = { sourceLanguage, targetLanguage };
        this.retiredSession = Math.max(this.retiredSession, sessionId - 1);
        this.publish({
          settings: { ...this.current().settings, ...latest },
          readerSession: recognition && { ...recognition, sourceLanguage },
        });
        onCommit(saved !== false);
      },
    );
    return { unlisten, latest: () => latest };
  }

  reset(): void {
    this.retiredSession = Math.max(
      this.retiredSession,
      this.latest.sessionId,
      this.readerGeneration,
    );
    this.captureError = null;
  }

  private readerChanged(session: ReaderEvent | null) {
    if (
      !session?.recognition ||
      session.sessionId <= this.retiredSession ||
      session.sessionId < this.readerGeneration
    )
      return;
    this.readerGeneration = session.sessionId;
    this.retiredSession = Math.max(this.retiredSession, session.sessionId - 1);
    this.publish({
      running: true,
      startFailure: undefined,
      readerSession: { ...session.recognition, sourceLanguage: session.sourceLanguage },
    });
  }

  async listen(): Promise<void> {
    const ready = await this.listeners.listen([
      ...["overlay-session-started", "session-reader-changed"].map((name) =>
        window.TauriBridge.event.listen(name, ({ payload }) =>
          this.readerChanged(payload as ReaderEvent),
        ),
      ),
      window.TauriBridge.event.listen("subtitle-activity", ({ payload }) => {
        this.activity(payload);
      }),
      window.TauriBridge.event.listen("translation-update", ({ payload }) => {
        const line = payload as { displayState?: string } | null;
        if (line?.displayState === "translated") recordTranslation();
      }),
      window.TauriBridge.event.listen("capture-status", ({ payload }) => {
        const status = payload as {
          sessionId?: number;
          isError?: boolean;
          message?: string;
          faultCode?: string;
          feedbackToken?: string;
        } | null;
        if (status?.sessionId !== undefined && status.sessionId <= this.retiredSession) return;
        if (status?.isError) {
          this.captureError =
            status.faultCode === "DISPLAY_CHANGED"
              ? "selector.displayChanged"
              : (status.message ?? "Screen capture failed");
          const faultCode = [
            "CAPTURE_FAILED",
            "OCR_FAILED",
            "OCR_INIT_FAILED",
            "DISPLAY_CHANGED",
          ].includes(status.faultCode ?? "")
            ? status.faultCode
            : "APP_ERROR";
          this.publish({
            error: this.captureError,
            captureFault: {
              message: this.captureError,
              code: faultCode ?? "APP_ERROR",
              token: status.feedbackToken,
            },
          });
        } else if (status?.message) {
          this.publish({ captureWarning: status.message });
        }
      }),
      window.TauriBridge.event.listen("translation-interrupted", ({ payload }) => {
        const sessionId = (payload as { sessionId?: unknown } | null)?.sessionId;
        if (
          typeof sessionId !== "number" ||
          !Number.isSafeInteger(sessionId) ||
          sessionId <= this.retiredSession ||
          sessionId < this.latest.sessionId
        ) {
          return;
        }
        this.retiredSession = sessionId;
        this.captureError ??=
          "Translation stopped unexpectedly. Select the subtitle area to start again.";
        this.publish({
          running: false,
          busy: "idle",
          notice: null,
          error: this.captureError,
        });
      }),
      window.TauriBridge.event.listen("translation-exited", ({ payload }) => {
        const returnHome = (payload as { returnHome?: unknown } | null)?.returnHome === true;
        this.onExit();
        const snapshot = this.current();
        const error =
          !snapshot.running && snapshot.error === this.captureError ? this.captureError : null;
        this.reset();
        this.publish({
          ...(returnHome ? { screen: "home" as const } : {}),
          running: false,
          busy: "idle",
          error,
          captureWarning: null,
          readerSession: undefined,
          notice: error || snapshot.startFailure ? null : "Translation stopped",
        });
      }),
    ]);
    if (ready && this.current().running && !window.TauriBridge.isBrowserMode()) {
      const status = await window.TauriBridge.invoke<ReaderEvent | null>("get_active_reader").catch(
        () => null,
      );
      if (!this.listeners.disposed && this.current().running) this.readerChanged(status);
    }
  }

  private activity(payload: unknown): void {
    if (!payload || typeof payload !== "object") return;
    const next = payload as Position & { state?: string };
    if (
      !Number.isSafeInteger(next.sessionId) ||
      !Number.isSafeInteger(next.captureId) ||
      next.captureId < 0 ||
      next.sessionId <= this.retiredSession ||
      (next.state !== "active" && next.state !== "waiting")
    ) {
      return;
    }
    const snapshot = this.current();
    if (!snapshot.running && snapshot.busy !== "starting") return;
    if (
      next.sessionId < this.latest.sessionId ||
      (next.sessionId === this.latest.sessionId && next.captureId <= this.latest.captureId)
    ) {
      return;
    }
    this.retiredSession = Math.max(this.retiredSession, next.sessionId - 1);
    this.latest = { sessionId: next.sessionId, captureId: next.captureId };
    if (this.captureError !== null) {
      if (snapshot.error === this.captureError) this.publish({ error: null });
      this.captureError = null;
    }
  }
}
