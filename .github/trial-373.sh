#!/bin/bash
# The trial for issue 373. "cold" is main's order. "answered" first lets Maestro open Settings once.
# Reproduced means both the active-app error and the driver's failed teardown are in the logs.
set -u
rm tests/journeys/smoke/*.phone.ts
# Only the part up to the first lookup and the version comparison.
cat > tests/journeys/phone-build/1-build-line.phone.ts <<'J'
import type { PhoneJourney } from "../phone-journey.ts";
export const journey: PhoneJourney = async (phone) => {
  phone.openApp();
  await phone.taps("phone-build/same-version.yaml");
};
J
printf 'appId: com.apple.Preferences\n---\n- launchApp\n- assertVisible: General\n' > "$RUNNER_TEMP/open.yaml"
now() { date -u +%T; }
load() { sysctl -n vm.loadavg; }

# Waits for the first lookup. While it stays unanswered, says what SpringBoard is doing.
watch_lookup() {
  local proof=$1 id=$2 log="" board="" since
  until log=$(grep -rl 'Getting device orientation' "$proof" --include='xctest_runner*.log' 2> /dev/null | head -1) && [ -n "$log" ]; do sleep 0.5; done
  since=$SECONDS
  board=$(xcrun simctl spawn "$id" launchctl list | awk '$3 == "com.apple.SpringBoard" {print $1}')
  echo "TRIAL lookup-start $(now) load $(load) SpringBoard pid $board"
  ps -Ao pid,pcpu,state,etime,comm -r | head -14 | cut -c1-150
  for wait in 8 25 50 75; do
    while (( SECONDS - since < wait )); do
      if grep -qE 'Device orientation is|Detected running apps|request: POST /(setPermissions|launchApp|viewHierarchy)' "$log"; then
        echo "TRIAL lookup-end after about $((SECONDS - since)) s"
        return
      fi
      sleep 0.5
    done
    echo "TRIAL still-waiting $wait s, load $(load)"
    ps -o pid,pcpu,state,time,comm -p "$board" | cut -c1-150
    sudo sample "$board" 2 -file "$RUNNER_TEMP/sample.txt" > /dev/null 2>&1
    sed -n '/^Call graph/,/^Total number/p' "$RUNNER_TEMP/sample.txt" | sed -n '1,70p' | cut -c1-210
  done
}

for start in cold cold answered cold answered cold answered cold; do
  (( SECONDS > 4200 )) && break
  turn=$((${turn:-0} + 1))
  echo "::group::start $turn $start"
  id=$(xcrun simctl create "Journey$turn" "$PHONE_MODEL" "$PHONE_SYSTEM")
  xcrun simctl boot "$id"
  xcrun simctl bootstatus "$id" > /dev/null
  echo "TRIAL $turn $start booted $(now) load $(load)"
  if [ "$start" = answered ]; then
    maestro --device "$id" test "$RUNNER_TEMP/open.yaml" > "$RUNNER_TEMP/open.txt" 2>&1 && warmed=yes || warmed=no
    echo "TRIAL $turn warmed $warmed $(now) load $(load)"
  fi
  proof="$RUNNER_TEMP/proof$turn"
  mkdir -p "$proof"
  watch_lookup "$proof" "$id" & watcher=$!
  outcome=passed
  npm run journeys:phone --workspace tests -- iphone "$id" "$APP_FILE" "$proof" > "$RUNNER_TEMP/journey.txt" 2>&1 || outcome=failed
  kill "$watcher" 2> /dev/null
  wait "$watcher" 2> /dev/null
  error=no; teardown=no
  grep -rqs 'Failed to get list of active applications' "$proof" && error=yes
  grep -rqsE "testHttpServer\]' failed" "$proof" && teardown=yes
  echo "TRIAL-RESULT $turn $start journey=$outcome active-app-error=$error teardown=$teardown $(now) load $(load)"
  if [ "$outcome" = failed ]; then
    grep -rhE 'Failed to get list|Detected running|request: |testHttpServer\]' "$proof" --include='xctest_runner*.log' | cut -c1-330 | head -40
    grep -E '^::error|Failed|Exception' "$RUNNER_TEMP/journey.txt" | cut -c1-300 | head -12
    echo "what SpringBoard logged"
    xcrun simctl spawn "$id" log show --last 6m --style compact --predicate 'process == "SpringBoard" AND (messageType == error OR messageType == fault OR subsystem CONTAINS[c] "accessibility" OR eventMessage CONTAINS[c] "hang" OR eventMessage CONTAINS[c] "watchdog")' 2> /dev/null | cut -c1-260 | tail -150
  fi
  xcrun simctl shutdown "$id"
  xcrun simctl delete "$id"
  echo "::endgroup::"
done
exit 0
