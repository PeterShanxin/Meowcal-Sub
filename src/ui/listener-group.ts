type Stop = () => void;

/** Keep successful registrations paired with their cleanup even when a
 * different bridge request fails before the last listener is ready. */
export async function listenTogether(requests: Promise<Stop | Stop[]>[]): Promise<Stop[]> {
  const results = await Promise.allSettled(requests);
  const stops = results.flatMap((item) => (item.status === "fulfilled" ? item.value : []));
  const failure = results.find((item) => item.status === "rejected");
  if (failure) {
    stops.forEach((stop) => stop());
    throw failure.reason;
  }
  return stops;
}

export class ListenerGroup {
  private stops: Stop[] = [];
  private closed = false;

  get disposed(): boolean {
    return this.closed;
  }

  add(...stops: Stop[]): boolean {
    if (this.closed) stops.forEach((stop) => stop());
    else this.stops.push(...stops);
    return !this.closed;
  }

  async listen(requests: Promise<Stop | Stop[]>[]): Promise<boolean> {
    try {
      return this.add(...(await listenTogether(requests)));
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
