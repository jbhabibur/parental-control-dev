cd /home/jbhabibur/circle/testing
chmod +x run-parent.sh run-child.sh run-safebrowser.sh

Kotlin বদলালে: ./run-parent.sh build / ./run-child.sh build / ./run-safebrowser.sh build

JS/JSX বদলালে: ./run-parent.sh metro / ./run-child.sh metro / ./run-safebrowser.sh metro

লগ দেখতে চাইলে: ./run-parent.sh debug / ./run-child.sh debug / ./run-safebrowser.sh debug




# 🛡️ Parental Control System

A comprehensive, real-time Parental Control & Digital Wellbeing platform built with **React Native (Android)**, **Kotlin Native Services**, **Node.js / Express**, **Socket.IO**, **PostgreSQL (Prisma)**, and **Redis**.

---

## 1. Overview & Architecture

The solution consists of four tightly integrated components:

| Component | Directory | Tech Stack | Role |
| :--- | :--- | :--- | :--- |
| **Child App (Client Agent)** | `child/` | React Native + Native Kotlin (`AccessibilityService`, `DevicePolicyManager`, `VpnService`, `UsageStatsManager`) | Policy enforcement, tamper resistance, app blocking, usage tracking, GPS/screen telemetry, and browser/DNS guard |
| **Parent App (Admin Controller)** | `parent/` | React Native + TypeScript + Socket.IO | Remote dashboard, app limits, geofencing, install/uninstall guard, safe browsing rules, alerts, and approval workflows |
| **Integrated Safe Web Browser** | `safebrowser/` | React Native + WebView + PowerDNS DoH/DoT | Dedicated child-safe browser with local + DNS-layer filtering, SafeSearch enforcement, and auto-linking with Child App |
| **Backend API & Realtime Sync** | `server/` | Node.js, Express, Prisma (PostgreSQL), Redis, Socket.IO | Auth, device binding, policy cache, WebSocket sync, browsing history, and PowerDNS DoH evaluation |

---

## 2. Feature Comparison & Implementation Checklist

### A. Child Application (`child/` — Client Agent)

#### Tamper Resistance & Anti-Uninstall
- ✅ **Accessibility Service Guard**: Blocks uninstallation, Force Stop, Clear Storage/Data/Cache, and permission revocation for both `com.childapp` and `com.safebrowser` across Launchers, Play Store, OEM stores (Xiaomi, Samsung, Itel/Transsion, Oppo, Vivo, Huawei), Settings, and PackageInstallers until Parent unbinds.
- ✅ **Android Device Owner & Device Admin**: Enforces `setUninstallBlocked`, `setUserControlDisabledPackages` (Android 11+), `DISALLOW_SAFE_BOOT`, `DISALLOW_FACTORY_RESET`, `DISALLOW_CONFIG_VPN`, and 4-state independent Install/Uninstall restrictions (`ALLOW_ALL` / `BLOCK_ALL`).
- ⬜ **iOS MDM Support**: Currently Android-only; iOS MDM profile enforcement is not implemented.
- ⬜ **Local Parent PIN / Biometric Unlock on Child App**: Unbinding/unlocking is currently authenticated remotely from the Parent App.

#### Role-Based Device & Feature Permissions
- ✅ **1-Device-1-Role Enforcement**: `DeviceRegistry` ensures a physical device cannot be bound as both Parent and Child.
- ✅ **Persistent Child Sessions**: Child and SafeBrowser credentials survive app restarts and device reboots; Parent unbind or Admin account deletion removes the server-side sessions and forces both apps back to setup.
- ✅ **Concurrent Parent Sessions**: Parent mobile and web sign-ins are tracked independently. Browser sessions do not register or lock a mobile device ID.
- ✅ **Strict App Access Control**: Priority-based enforcement (`Always Allowed`, `Blocked Apps`, `Daily/Individual Time Limits`, `Downtime Curfews`, and `Geofence Zones`).
- ✅ **Permission Locking (Device Owner)**: Locks Location, Camera, Microphone, Notifications, Storage, and Accessibility permissions to granted state.
- ✅ **Remote Lock & Internet Kill-Switch**: Instant device lock and local sinkhole `VpnService` (`InternetBlockVpnService`) controlled from Parent Dashboard.

#### In-App Permission Request Flow
- ✅ **Permission Setup**: Core overlay/accessibility access is identified as required; feature-specific Android permissions are optional, requested only after user action, and sent to app Settings after Android stops showing the system prompt.
- ✅ **Request Permission Prompt**: Blocked apps and blocked websites display an in-app `"Request Permission"` button that sends real-time requests (`APP_ACCESS`, `WEBSITE_ACCESS`) to the Parent App.
- ✅ **Temporary & Permanent Approval**: Parent can approve temporarily (15m / 30m / 60m / 120m) or permanently, with automatic expiry restoration.

#### DNS-Level Protection (PowerDNS / Circle / SafeGuard Style)
- ✅ **DoH (DNS-over-HTTPS) Verification**: Real-time `/api/safe-browsing/dns-check` integration supporting ISP PowerDNS RPZ (`NXDOMAIN` / `0.0.0.0` sinkhole).
- ✅ **System-Wide Private DNS (DoT)**: Automatically enforces `setGlobalPrivateDnsModeSpecifiedHost` on Android 10+ when provisioned as Device Owner.
- ✅ **Network Bypass Protection**: Blocks 3rd-party VPN/Proxy apps, Android Private DNS / VPN Settings pages, raw IPv4/IPv6 URLs, web proxies, translation proxies, and Google AMP bypasses.

#### Application Hardening & Integrity
- ✅ **Secure Local Storage**: Sensitive session tokens and device link credentials stored via `react-native-keychain` (Android Keystore) and private `SharedPreferences`.
- ⬜ **Root / Jailbreak & Frida/Tamper Detection**: Dedicated root/Magisk/hook detection check is not yet implemented.
- ⬜ **Encrypted Local Config Files**: Local `PolicyStore` preferences use Android private app storage (`MODE_PRIVATE`), not custom AES-encrypted files.

---

### B. Parent Application (`parent/` — Admin Controller)

#### Real-Time Activity Monitoring & Dashboard
- ✅ **Live Telemetry & Usage Analytics**: App usage statistics, daily/per-app usage breakdown, foreground/screen ON-OFF state, battery level, and GPS location.
- ✅ **Browsing History & Gallery Monitoring**: Real-time SafeBrowser & external browser URL logs (`ALLOWED`, `BLOCKED`, `FLAGGED`) and protected gallery view.

#### Instant Incident & Content Alerts
- ✅ **Real-Time Socket Alerts**: Instant notifications for website blocks, prohibited categories (Adult, Gambling, Malware, Phishing, Social Media), missing permissions, and access requests.
- ⬜ **FCM Push Notifications (Background/Killed State)**: Socket.IO real-time alerts work when connected; Firebase Cloud Messaging (FCM) background push delivery is partially wired via `fcmToken` schema and needs full FCM service setup for killed-app wakeups.

#### Granular Screen Time & Schedule Management
- ✅ **Total & Individual App Quotas**: Daily total time limits, per-app limits, weekday/weekend/custom day presets, and downtime schedules.
- ✅ **Geofence-Bound Rules**: Google Maps link-paste geofence zones with configurable radius (`100m` – `1000m`).
- ✅ **4-State Install & Uninstall Guard**: Independent `BLOCK_ALL` / `ALLOW_ALL` toggles for app installation and uninstallation (`AppInstallProtectionScreen`).

#### End-to-End Security Architecture
- ✅ **Authentication & 2FA / OTP**: JWT authentication, email OTP verification, and server-side MFA/TOTP encryption utilities (`mfa-encryption.js`).
- ✅ **Multi-Device Parent Authentication**: OTP-verified Parent accounts can keep mobile and web sessions active concurrently; an explicit sign-out ends only that session.
- ✅ **Strict Device Ownership Authorization**: Every parent endpoint verifies `verifyDeviceOwnership(parentId, deviceId)`.
- ⬜ **Biometric Login on Parent App**: Fingerprint/FaceID prompt on Parent App launch is not yet added.
- ⬜ **mTLS / TLS 1.3 Certificate Pinning**: Standard HTTPS/TLS is supported via server deployment; mutual TLS (mTLS) and client-side SSL certificate pinning are not yet configured.

---

### C. Integrated Safe Web Browser (`safebrowser/`)

#### Integrated Deployment & Policy Sync
- ✅ **Child-Bound SafeBrowser**: SafeBrowser verifies the Child app's shared device ID, establishes its own persistent session, and cannot operate without an active Child binding.
- ✅ **Auto-Unbind Sync**: Listens for `child:unbound` and automatically clears local pairing when Parent unbinds the device.
- ✅ **Self-Protection**: Protected against uninstall and Clear Storage/Cache by Child App's Device Owner + Accessibility Guard, plus standalone `SafeBrowserDeviceAdminReceiver`.

#### Real-Time Content & URL Filtering
- ✅ **3-Layer Filtering Engine**:
  1. Local instant URL/scheme/IP/proxy/AMP & keyword filter.
  2. Server policy sync (`BLOCKLIST` / `WHITELIST_ONLY`, custom domain rules, category toggles).
  3. PowerDNS DoH backend verification.
- ✅ **SafeSearch Enforcement**: Automatically enforces SafeSearch on Google, Bing, DuckDuckGo, and YouTube Restricted Mode.

#### Cross-App Compatibility
- ✅ **Real-Time Browser Sync & External Browser Guard**: Logs SafeBrowser and external browser/In-App WebView visits to Parent Dashboard; supports SafeBrowser-Only Mode, Incognito blocking, and Browser Secure DNS blocking.

---

## 3. Quick Setup & Build Commands

### Backend (`server/`)
```bash
cd server
npm install
npx prisma migrate deploy
npx prisma generate
npm run dev
```

### Android Apps (`parent/`, `child/`, `safebrowser/`)
```bash
# Release / device install scripts in repository root:
./build-release.sh
./install-safebrowser.sh
```

### Device Owner Provisioning (Recommended for Full OS Lockdown)
On a freshly reset Android device (or with all Google/vendor accounts temporarily removed):
```bash
adb shell dpm set-device-owner com.childapp/.ChildDeviceAdminReceiver
```

### ISP PowerDNS Setup (Optional Network-Layer Filtering)
1. Ensure your PowerDNS / `dnsdist` server exposes:
   - **DoH JSON endpoint**: `https://dns.your-isp.com/dns-query` (returning `Status: 3` NXDOMAIN or `0.0.0.0` for blocked domains).
   - **DoT (TLS on port 853)**: `dns.your-isp.com` with a valid SSL certificate.
2. In **Parent App → Website Restrictions → PowerDNS & External Browser Guard**, enter both values and tap **Save PowerDNS Profile**.



আপনার প্রোজেক্টের Parent App → Website Restrictions → PowerDNS & External Browser Guard সেকশনে (এবং README.md-তে) থাকা এই ৩টি অপশনের কাজ নিচে সহজভাবে দেওয়া হলো:

১. ISP PowerDNS DoH Endpoint
উদাহরণ: https://dns.your-isp.com/dns-query
কাজ: এটি আপনার PowerDNS / dnsdist সার্ভারের DNS-over-HTTPS (DoH) JSON এন্ডপয়েন্ট URL।
SafeBrowser কোনো ওয়েবসাইট লোড করার আগে ব্যাকএন্ডের /api/safe-browsing/dns-check-এর মাধ্যমে এই URL-এ চেক করে ডোমেইনটি ISP-এর ব্লকলিস্টে (RPZ) আছে কি না। PowerDNS সার্ভার যদি NXDOMAIN (Status: 3) বা 0.0.0.0 রিটার্ন করে, তাহলে সাইটটি ব্লক হয়ে যায় (dnsFilterService.ts)।
২. Android Private DNS (DoT) Hostname
উদাহরণ: dns.your-isp.com (এখানে https:// বা /dns-query থাকবে না, শুধু হোস্টনেম, আর সার্ভারটি Port 853-এ valid SSL সহ চলতে হবে)।
কাজ: এটি DNS-over-TLS (DoT) সার্ভারের ঠিকানা।
চাইল্ড ডিভাইস Device Owner হিসেবে সেটআপ করা থাকলে (Android 10+), Child App অটোমেটিক ফোনের সিস্টেম-ওয়াইড Private DNS-এ এই হোস্টনেমটি লক করে দেয় (PolicyStore.kt)।
এর ফলে শুধু SafeBrowser নয়, চাইল্ড ফোনের সব অ্যাপ ও ব্রাউজারের ইন্টারনেট রিকোয়েস্ট আপনার PowerDNS সার্ভার দিয়ে ফিল্টার হয়।
৩. Save PowerDNS Profile
কাজ: উপরের দুটি মান (DoH Endpoint এবং DoT Hostname) ইনপুট দিয়ে Save PowerDNS Profile বাটনে চাপ দিলে সেগুলো সার্ভারে সেভ হয় এবং চাইল্ড ডিভাইস ও SafeBrowser-এ সিঙ্ক হয়ে যায়।
নোট: এটি Optional (ঐচ্ছিক)—আপনার নিজস্ব বা ISP-এর PowerDNS সার্ভার না থাকলে এগুলো খালি রাখলেও প্রোজেক্টের নিজস্ব ওয়েবসাইট ব্লকলিস্ট কাজ করবে।