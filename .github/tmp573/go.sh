#!/bin/bash
# go.sh <file> <hold> <n>
app=com.skyhighinfinitetechwork.questing.test; d="$RUNNER_TEMP/out/$3-$1-$2"; mkdir -p "$d"
xcrun simctl terminate "$PHONE" $app 2> /dev/null
SIMCTL_CHILD_DYLD_INSERT_LIBRARIES="$RUNNER_TEMP/watch.dylib" SIMCTL_CHILD_W573_HOLD=$2 SIMCTL_CHILD_W573_OUT="$d/watch.txt" xcrun simctl launch "$PHONE" $app
[ "$3" = 1 ] || keep=--no-reinstall-driver
maestro --device "$PHONE" test -e APP_ID=$app $keep --test-output-dir "$d" ".github/tmp573/$1.yaml" > "$d/said.txt" 2>&1
echo "=== $3 $1 hold $2: maestro ended with $? (load $(sysctl -n vm.loadavg))"
tail -4 "$d/said.txt"
grep -v '^    ' "$d/watch.txt" | head -40
find "$d" -name device-simulator.log -exec grep -hE 'QuestingTest\[|SpringBoard\[' {} + | grep -E 'assertions? remaining|\] failedConnection|handleKeyboardChange: resign|\[com.apple.KeyboardArbiter:Client\] XPC connection|signalKeyboardChange|adds a string|inserts text' | cut -c12-26,43-60,70-230 | tail -${4:-24}
