export function springCurve(stiffness = 380, damping = 27) {
  const hz = 240;
  const samples = [0];
  let position = 0,
    velocity = 0;
  for (let frame = 1; frame <= 3 * hz; frame++) {
    velocity += (stiffness * (1 - position) - damping * velocity) / hz;
    position += velocity / hz;
    samples.push(position);
    if (Math.abs(1 - position) < 0.0008 && Math.abs(velocity) < 0.01) break;
  }
  const last = samples.length - 1;
  const points = samples.flatMap((value, index) =>
    index % 3 === 0 && index < last
      ? [`${value.toFixed(4)} ${((100 * index) / last).toFixed(2)}%`]
      : [],
  );
  points.push("1 100%");
  return { duration: Math.round((last / hz) * 1000), easing: `linear(${points.join(", ")})` };
}

export function islandDimensions({ width, height }: { width: number; height: number }) {
  return {
    width: `${width}px`,
    height: `${height}px`,
    // A theme may cut the island its own corners.
    borderRadius: `var(--island-corners, ${Math.min(height / 2, 20)}px)`,
  };
}

const spring = springCurve();
export function islandTiming(reduced: boolean, collapse: boolean) {
  if (reduced) return { duration: 0, easing: "linear" };
  return collapse ? { duration: 260, easing: "cubic-bezier(.4,0,.6,1)" } : spring;
}

/** Reduced motion is on when Windows asks for it or the app setting does. */
export function prefersReducedMotion(): boolean {
  return (
    document.documentElement.dataset.reduceMotion === "true" ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}
