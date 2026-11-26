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
]);

/**
 * Policy Priority Levels (1 = Highest, 4 = Lowest, 5 = No Policy / Unrestricted)
 * Note: An App Access Request is NOT a new policy category.
 * Temporary approval temporarily lifts an active BLOCK until temporaryUnlockUntil expires,
 * after which the app automatically reverts to BLOCKED.
 * Permanent approval explicitly moves the app to ALWAYS_ALLOWED (Priority 2).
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
 * Computes effective 5-level policy lists and single effectivePolicy per app.
 *
 * Strict Priority & Mutual Exclusion:
 * 1. SYSTEM_PROTECTED (Highest priority · Always allowed · Never blocked/limited)
 * 2. ALWAYS_ALLOWED   (Parent controlled · Always allowed · Cannot be blocked/limited while here)
 * 3. BLOCKED          (Parent blocked · Cannot have app limit while blocked.
 *                      If temporaryUnlockUntil > now, temporarily allowed in native overlay until timestamp expires,
 *                      then automatically restores BLOCKED)
 * 4. APP_LIMIT        (Lowest priority · Only applies to apps NOT in 1, 2, or 3)
 * 5. UNRESTRICTED     (No active restriction)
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
  // Map of packageName -> expiration epoch ms for offline-capable native Child expiration
  const temporaryUnlocks = {};
  const enrichedApps = [];

  for (const app of installedApps) {
    if (!app || !app.packageName) continue;
    const pkg = app.packageName;
    const isSystemProtected = isExemptSystemOrDialerApp(app);

    // Priority 1: System Protected Apps + Emergency Apps
    if (isSystemProtected) {
      systemProtectedPackages.push(pkg);
      allowedPackages.push(pkg);
      enrichedApps.push({
        ...app,
        isBlocked: false,
        isAlwaysAllowed: false,
        isTemporarilyUnlocked: false,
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
        // Temporarily unlocked: allow on child until unlockUntilMs, then auto-restore BLOCK
        temporarilyUnlockedPackages.push(pkg);
        temporaryUnlocks[pkg] = unlockUntilMs;
        allowedPackages.push(pkg);
        enrichedApps.push({
          ...app,
          isBlocked: true, // Underlying policy remains BLOCKED
          isAlwaysAllowed: false,
          isTemporarilyUnlocked: true,
          temporaryUnlockUntil: new Date(unlockUntilMs).toISOString(),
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
          effectivePolicy: POLICY_CATEGORIES.BLOCKED,
          policyPriority: 3,
        });
      }
      continue;
    }

    // Priority 4: App Limit Policies (only for apps NOT in Priority 1, 2, or 3)
    if (rawLimitedSet.has(pkg)) {
      limitedPackages.push(pkg);
      allowedPackages.push(pkg);
      enrichedApps.push({
        ...app,
        isBlocked: false,
        isAlwaysAllowed: false,
        isTemporarilyUnlocked: false,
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
    enrichedApps,
  };
};
