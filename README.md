adb -s emulator-5554 shell dpm set-device-owner com.childapp/.ChildDeviceAdminReceiver


Device Owner মোডের ক্ষেত্রে উত্তর হলো:

পিসি/ADB ছাড়া সরাসরি ফোন থেকে: হ্যাঁ, Factory Reset (অথবা একদম নতুন ফোন) ছাড়া Device Owner সেট করার কোনো অফিশিয়াল উপায় নেই। Android OS নিরাপত্তার কারণে পুরনো/ব্যবহৃত ফোনে (যেখানে আগে থেকেই ইউজারের অ্যাকাউন্ট ও ডেটা আছে) সরাসরি Device Owner হতে দেয় না।
Factory Reset ছাড়া Device Owner করার একমাত্র উপায়: ফোনের সব Google/অন্যান্য অ্যাকাউন্ট Settings থেকে রিমুভ করে পিসি থেকে adb shell dpm set-device-owner ... কমান্ড চালানো (তবে সাধারণ ইউজারের জন্য পিসি ও USB Debugging ব্যবহার করা কঠিন)।
তাহলে Play Store-এর Parental Control অ্যাপগুলো Factory Reset ছাড়াই কীভাবে চলে?

জনপ্রিয় consumer parental control অ্যাপগুলো (যেমন Qustodio, Bark ইত্যাদি) সাধারণত Device Owner ব্যবহার করে না। তারা Factory Reset ছাড়াই কাজ করার জন্য অ্যাপের ভেতর থেকে ইউজারের মাধ্যমে নিচের permission-গুলো অন করিয়ে নেয়:

Accessibility Service: কোন অ্যাপ ওপেন হচ্ছে তা দেখে সাথে সাথে block করতে এবং Settings-এ গিয়ে কেউ যেন অ্যাপটি uninstall বা permission বন্ধ করতে না পারে তা আটকাতে।
Usage Access (PACKAGE_USAGE_STATS): কোন অ্যাপ কতক্ষণ ব্যবহৃত হচ্ছে তা ট্র্যাক করতে।
Display over other apps (SYSTEM_ALERT_WINDOW): ব্লক করা অ্যাপ বা টাইম লিমিট শেষ হলে উপরে লক স্ক্রিন দেখাতে।
Device Admin (সাধারণ): যাতে সরাসরি অ্যাপ আইকন থেকে বা সহজে uninstall না করা যায়।
Local VPN (VpnService): root বা Device Owner ছাড়াই ব্রাউজার/অ্যাপের ওয়েবসাইট ও ডোমেইন ফিল্টার করতে।

সংক্ষেপে:

যদি সবচেয়ে শক্ত লকডাউন (যেমন: system-level অ্যাপ হাইড, factory reset ব্লক, ADB/uninstallation সম্পূর্ণ বন্ধ) চান, তাহলে production-এ QR Code Provisioning (Factory Reset অবস্থায়) অথবা সেটআপের সময় ADB লাগবেই।
আর যদি Factory Reset ছাড়া সাধারণ ইউজারদের ফোনে ইনস্টল করাতে চান, তাহলে Accessibility + Usage Access + Overlay + Device Admin + VPN দিয়েই ৯০% parental control ফিচার করা যায় (আপনার প্রজেক্টেও ইতিমধ্যে AppBlockerAccessibilityService এর মতো সার্ভিস রয়েছে)।




1. 