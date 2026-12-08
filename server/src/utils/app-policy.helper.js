// Essential emergency, dialer, and core system packages that must never be blocked.
export const EMERGENCY_AND_DIALER_PACKAGES = new Set([
  "com.android.phone",
  "com.android.dialer",
  "com.google.android.dialer",
  "com.samsung.android.dialer",
  "com.miui.incallui",
  "com.android.incallui",
  "com.android.server.telecom",
  "com.android.emergency",
  "com.google.android.apps.safetyhub",
  "com.android.settings",
  "com.android.systemui",
  "com.childapp",
  "com.safebrowser",
  "com.google.android.photopicker",
  "com.android.photopicker",
  "com.google.android.providers.media.module",
]);

/**
 * Policy Priority Levels (1 = Highest, 4 = Lowest, 5 = No Policy / Unrestricted)
 */
export const POLICY_CATEGORIES = {
  SYSTEM_PROTECTED: "SYSTEM_PROTECTED", // Priority 1: System Protected + Emergency Apps
  ALWAYS_ALLOWED: "ALWAYS_ALLOWED",     // Priority 2: Parent Always Allowed
  BLOCKED: "BLOCKED",                   // Priority 3: Parent Blocked Apps
  APP_LIMIT: "APP_LIMIT",               // Priority 4: App Limit Policies
  UNRESTRICTED: "UNRESTRICTED",         // Priority 5: No Policy / Standard Allowed
};

/**
 * Priority 1 check: Checks whether an app is an emergency, dialer, or core system package.
 */
export const isExemptSystemOrDialerApp = (app) => {
  if (!app) return false;
  return Boolean(
    app.isSystemApp ||
      app.isEmergencyApp ||
      EMERGENCY_AND_DIALER_PACKAGES.has(app.packageName),
  );
};

/**
 * Extracts the set of package names currently targeted by active AppLimitRules.
 */
export const extractLimitedPackagesSet = (activeRules = []) => {
  const set = new Set();
  if (!Array.isArray(activeRules)) return set;
  for (const rule of activeRules) {
    if (!rule || rule.isActive === false) continue;
    const targets = Array.isArray(rule.targetPackages)
      ? rule.targetPackages
      : [];
    for (const pkg of targets) {
      if (pkg && typeof pkg === "string") {
        set.add(pkg);
      }
    }
  }
  return set;
};

/**
 * Computes effective 5-level policy lists, temporary access unlocks, and per-package uninstall unlocks.
 */
export const computeEffectiveAppLists = (
  installedApps = [],
  activeRules = [],
) => {
  const nowMs = Date.now();
  const rawLimitedSet = extractLimitedPackagesSet(activeRules);

  const systemProtectedPackages = [];
  const alwaysAllowedPackages = [];
  const blockedPackages = [];
  const limitedPackages = [];
  const allowedPackages = [];
  const temporarilyUnlockedPackages = [];
  const temporaryUnlocks = {};
  const uninstallUnlockedPackages = [];
  // Map of packageName -> expiration epoch ms for 10-minute approved APP_UNINSTALL window
  const uninstallUnlocks = {};
  const enrichedApps = [];

  for (const app of installedApps) {
    if (!app || !app.packageName) continue;
    const pkg = app.packageName;
    const isSystemProtected = isExemptSystemOrDialerApp(app);

    const uninstallUntilMs = app.uninstallUnlockUntil
      ? new Date(app.uninstallUnlockUntil).getTime()
      : 0;
    const isUninstallUnlockedNow =
      !isSystemProtected &&
      Number.isFinite(uninstallUntilMs) &&
      uninstallUntilMs > nowMs;

    if (isUninstallUnlockedNow) {
      uninstallUnlockedPackages.push(pkg);
      uninstallUnlocks[pkg] = uninstallUntilMs;
    }

    // Priority 1: System Protected Apps + Emergency Apps
    if (isSystemProtected) {
      systemProtectedPackages.push(pkg);
      allowedPackages.push(pkg);
      enrichedApps.push({
        ...app,
        isBlocked: false,
        isAlwaysAllowed: false,
        isTemporarilyUnlocked: false,
        isUninstallUnlocked: false,
        effectivePolicy: POLICY_CATEGORIES.SYSTEM_PROTECTED,
        policyPriority: 1,
      });
      continue;
    }

    // Priority 2: Parent Always Allowed
    if (app.isAlwaysAllowed) {
      alwaysAllowedPackages.push(pkg);
      allowedPackages.push(pkg);
      enrichedApps.push({
        ...app,
        isBlocked: false,
        isAlwaysAllowed: true,
        isTemporarilyUnlocked: false,
        isUninstallUnlocked: isUninstallUnlockedNow,
        uninstallUnlockUntil: isUninstallUnlockedNow
          ? new Date(uninstallUntilMs).toISOString()
          : null,
        effectivePolicy: POLICY_CATEGORIES.ALWAYS_ALLOWED,
        policyPriority: 2,
      });
      continue;
    }

    // Priority 3: Parent Blocked Apps (with Temporary Access expiration check)
    if (app.isBlocked) {
      const unlockUntilMs = app.temporaryUnlockUntil
        ? new Date(app.temporaryUnlockUntil).getTime()
        : 0;
      const isTempUnlockedNow =
        Number.isFinite(unlockUntilMs) && unlockUntilMs > nowMs;

      if (isTempUnlockedNow) {
        temporarilyUnlockedPackages.push(pkg);
        temporaryUnlocks[pkg] = unlockUntilMs;
        allowedPackages.push(pkg);
        enrichedApps.push({
          ...app,
          isBlocked: true,
          isAlwaysAllowed: false,
          isTemporarilyUnlocked: true,
          temporaryUnlockUntil: new Date(unlockUntilMs).toISOString(),
          isUninstallUnlocked: isUninstallUnlockedNow,
          uninstallUnlockUntil: isUninstallUnlockedNow
            ? new Date(uninstallUntilMs).toISOString()
            : null,
          effectivePolicy: POLICY_CATEGORIES.BLOCKED,
          policyPriority: 3,
        });
      } else {
        blockedPackages.push(pkg);
        enrichedApps.push({
          ...app,
          isBlocked: true,
          isAlwaysAllowed: false,
          isTemporarilyUnlocked: false,
          temporaryUnlockUntil: null,
          isUninstallUnlocked: isUninstallUnlockedNow,
          uninstallUnlockUntil: isUninstallUnlockedNow
            ? new Date(uninstallUntilMs).toISOString()
            : null,
          effectivePolicy: POLICY_CATEGORIES.BLOCKED,
          policyPriority: 3,
        });
      }
      continue;
    }

    // Priority 4: App Limit Policies (with Temporary Access expiration check)
    if (rawLimitedSet.has(pkg)) {
      const unlockUntilMs = app.temporaryUnlockUntil
        ? new Date(app.temporaryUnlockUntil).getTime()
        : 0;
      const isTempUnlockedNow =
        Number.isFinite(unlockUntilMs) && unlockUntilMs > nowMs;

      if (isTempUnlockedNow) {
        temporarilyUnlockedPackages.push(pkg);
        temporaryUnlocks[pkg] = unlockUntilMs;
      }

      limitedPackages.push(pkg);
      allowedPackages.push(pkg);
      enrichedApps.push({
        ...app,
        isBlocked: false,
        isAlwaysAllowed: false,
        isTemporarilyUnlocked: isTempUnlockedNow,
        temporaryUnlockUntil: isTempUnlockedNow
          ? new Date(unlockUntilMs).toISOString()
          : null,
        isUninstallUnlocked: isUninstallUnlockedNow,
        uninstallUnlockUntil: isUninstallUnlockedNow
          ? new Date(uninstallUntilMs).toISOString()
          : null,
        effectivePolicy: POLICY_CATEGORIES.APP_LIMIT,
        policyPriority: 4,
      });
      continue;
    }

    // Priority 5: Unrestricted / No Policy
    allowedPackages.push(pkg);
    enrichedApps.push({
      ...app,
      isBlocked: false,
      isAlwaysAllowed: false,
      isTemporarilyUnlocked: false,
      isUninstallUnlocked: isUninstallUnlockedNow,
      uninstallUnlockUntil: isUninstallUnlockedNow
        ? new Date(uninstallUntilMs).toISOString()
        : null,
      effectivePolicy: POLICY_CATEGORIES.UNRESTRICTED,
      policyPriority: 5,
    });
  }

  return {
    systemProtectedPackages,
    alwaysAllowedPackages,
    blockedPackages,
    limitedPackages,
    allowedPackages,
    temporarilyUnlockedPackages,
    temporaryUnlocks,
    uninstallUnlockedPackages,
    uninstallUnlocks,
    enrichedApps,
  };
};
