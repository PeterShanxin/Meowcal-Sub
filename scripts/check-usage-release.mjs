const env = process.env;

function requireApproval(condition, message) {
  if (!condition) throw new Error(message);
}

function requireReceiverOrigin() {
  const receiver = URL.parse(env.MEOWCAL_FEEDBACK_URL ?? "");
  requireApproval(
    receiver?.protocol === "https:" &&
      receiver.pathname === "/" &&
      !receiver.username &&
      !receiver.password &&
      !receiver.search &&
      !receiver.hash,
    "Usage statistics need a configured HTTPS receiver origin.",
  );
}

if (process.argv[2] === "release") {
  requireApproval(
    /^\d+\.\d+\.\d+$/.test(env.RELEASE_VERSION ?? "") &&
      env.MEOWCAL_USAGE_APPROVED_VERSION === env.RELEASE_VERSION,
    "Usage statistics need the exact approved version before reserving a release tag.",
  );
  requireApproval(
    /^[0-9a-f]{40}$/.test(env.RELEASE_SHA ?? "") &&
      env.MEOWCAL_USAGE_APPROVED_SHA === env.RELEASE_SHA,
    "Usage statistics need the exact approved commit.",
  );
  requireApproval(
    env.MEOWCAL_STORE_USAGE_DISCLOSED_VERSION === env.RELEASE_VERSION,
    "Store disclosure must cover the exact release.",
  );
  requireReceiverOrigin();
} else if (process.argv[2] === "package") {
  // A release forwards its validated version unconditionally; manual and preflight builds do not.
  const releaseRef = "PeterShanxin/Meowcal-Sub/.github/workflows/release.yml@refs/heads/main";
  const official = env.GITHUB_WORKFLOW_REF === releaseRef;
  if (official || env.MEOWCAL_USAGE_RELEASE_VERSION) {
    requireApproval(
      /^\d+\.\d+\.\d+$/.test(env.MEOWCAL_USAGE_RELEASE_VERSION ?? "") &&
        env.MEOWCAL_USAGE_ENABLED === "1",
      "Usage statistics are disabled in an approved release package.",
    );
    requireReceiverOrigin();
    requireApproval(
      env.MEOWCAL_USAGE_RELEASE_CHANNEL !== "store" || env.MEOWCAL_STORE_USAGE_DISCLOSED === "1",
      "Store disclosure is missing in an approved release package.",
    );
  } else {
    requireApproval(
      env.MEOWCAL_USAGE_ENABLED !== "1",
      "Usage statistics must be disabled in preflight and manual packages.",
    );
  }
} else {
  throw new Error("Expected release or package mode.");
}
