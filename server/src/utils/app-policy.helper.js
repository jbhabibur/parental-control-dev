// Essential emergency, dialer, and core system packages that must never be blocked.
// Extend this list with OEM dialer/emergency packages as needed during testing.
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
 * Checks whether an app is an emergency, dialer, or core system package.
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
 * Computes effective blocked, allowed, and always-allowed package lists.
 * Priority:
 * 1. Emergency / Dialer / System apps -> always allowed, never blocked.
 * 2. AlwaysAllowed apps -> always allowed; must be removed from AlwaysAllowed before blocking.
 * 3. Remaining apps -> blocked when isBlocked is true, allowed when isBlocked is false.
 */
export const computeEffectiveAppLists = (installedApps = []) => {
  const blockedPackages = [];
  const alwaysAllowedPackages = [];
  const allowedPackages = [];

  for (const app of installedApps) {
    const exempt = isExemptSystemOrDialerApp(app);

    if (exempt) {
      allowedPackages.push(app.packageName);
      if (app.isAlwaysAllowed) {
        alwaysAllowedPackages.push(app.packageName);
      }
      continue;
    }

    if (app.isAlwaysAllowed) {
      alwaysAllowedPackages.push(app.packageName);
      allowedPackages.push(app.packageName);
      continue;
    }

    if (app.isBlocked) {
      blockedPackages.push(app.packageName);
    } else {
      allowedPackages.push(app.packageName);
    }
  }

  return {
    blockedPackages,
    allowedPackages,
    alwaysAllowedPackages,
  };
};
