ধাপ ১: Parent অ্যাপের জন্য আলাদা পোর্ট (8082)-এ Metro Bundler চালু করুন
npx react-native start --port=8082

ধাপ ২: নতুন আরেকটি টার্মিনাল ট্যাব ওপেন করে Parent অ্যাপ বিল্ড ও রান করুন
adb -s 147823857M003972 reverse tcp:8082 tcp:8082
npx react-native run-android --device=147823857M003972 --port=8082

cd ~/projects/parental-control-dev/child
npx react-native start --port=8081

cd ~/projects/parental-control-dev/child

# ১. শুধুমাত্র Child ডিভাইসের জন্য পোর্ট 8081 ফরোয়ার্ড করুন

adb -s 9a8a11cb reverse tcp:8081 tcp:8081
npx react-native run-android --device=9a8a11cb --port=8081
