type Stop = () => void;

/** Own each native subscription as soon as it resolves. Closing Home can
 * happen while the bridge is still answering a different request. */
export class ListenerGroup {
  private stops: Stop[] = [];
  private closed = false;

  get disposed(): boolean {
    return this.closed;
  }

  add(stop: Stop): boolean {
    if (this.closed) stop();
    else this.stops.push(stop);
    return !this.closed;
  }

  async listen(requests: Promise<Stop | void>[]): Promise<boolean> {
    try {
      await Promise.all(
        requests.map(async (request) => {
          const stop = await request;
          if (stop) this.add(stop);
        }),
      );
      return !this.closed;
    } catch (error) {
      this.dispose();
      throw error;
    }
  }

  dispose(): void {
    this.closed = true;
    this.stops.splice(0).forEach((stop) => stop());
  }
}
