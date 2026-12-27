#!/usr/bin/env bash
# Puts this commit's own code, pictures and settings into an iPhone app whose native parts were built earlier.
# It runs the same scripts Xcode runs in a full build, so the result is the same app. Give it the folder that
# holds the .app and the hermesc that came with it.
set -euo pipefail

folder=$(cd "$1" && pwd)
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
app=$(ls -d "$folder"/*.app)

# Nothing from the earlier commit may stay behind. If a step below fails, there is no app to test.
rm -rf "$app/main.jsbundle" "$app/assets" "$app/EXConstants.bundle/app.config"

cd "$root/app"
entry=$(node -e "require('expo/scripts/resolveAppEntry')" "$PWD" ios absolute | tail -n 1)
cli=$(node --print "require.resolve('@expo/cli', { paths: [require.resolve('expo/package.json')] })")
CONFIGURATION=Release PLATFORM_NAME=iphonesimulator \
  PROJECT_ROOT="$PWD" CONFIGURATION_BUILD_DIR="$folder" UNLOCALIZED_RESOURCES_FOLDER_PATH="$(basename "$app")" \
  PRODUCT_SETTINGS_PATH="$app/Info.plist" HERMES_CLI_PATH="$folder/hermesc" \
  ENTRY_FILE="$entry" CLI_PATH="$cli" BUNDLE_COMMAND=export:embed \
  "$root/node_modules/react-native/scripts/react-native-xcode.sh"
rm "$folder/main.jsbundle"

node "$root/node_modules/expo-constants/scripts/getAppConfig.js" "$PWD" "$app/EXConstants.bundle" ios false production
build_number=$(node --print "JSON.parse(fs.readFileSync(process.argv[1], 'utf8')).ios.buildNumber" "$app/EXConstants.bundle/app.config")
/usr/libexec/PlistBuddy -c "Set :CFBundleVersion $build_number" "$app/Info.plist"
