#!/usr/bin/env bash
# Restart the workloads of every LynqNode of a LynqForm, maxSkew at a time, and wait for the
# rollout. Exits 0 when it is Complete and 1 when it is Failed or takes longer than TIMEOUT.
#
#   ./restart.sh NAMESPACE LYNQFORM VALUE      e.g. ./restart.sh shops web "build-$BUILD_NUMBER"
#
# VALUE must differ from the last one: an unchanged value changes nothing. The LynqForm needs
# rollout.maxSkew > 0, which is what makes Lynq report status.rollout.
set -euo pipefail
ns="$1" form="$2" value="$3"
kubectl=(${KUBECTL:-kubectl})
timeout="${TIMEOUT:-1800}"

get() { "${kubectl[@]}" -n "$ns" get lynqform "$form" -o "jsonpath=$1"; }

"${kubectl[@]}" -n "$ns" patch lynqform "$form" --type merge \
  -p "{\"spec\":{\"rollout\":{\"restartedAt\":\"$value\"}}}"
generation="$(get '{.metadata.generation}')"

deadline=$((SECONDS + timeout)) last=""
while ((SECONDS < deadline)); do
  # A zero count is omitted from the status, so read the fields "|"-separated and default them.
  IFS='|' read -r target phase ready total < <(get '{.status.rollout.targetGeneration}|{.status.rollout.phase}|{.status.rollout.readyUpdatedNodes}|{.status.rollout.totalNodes}{"\n"}')
  ready="${ready:-0}" total="${total:-0}"
  # Until the LynqForm controller has seen this generation, the status describes the last rollout.
  if [[ "$target" == "$generation" ]]; then
    case "$phase" in
      Complete) echo "Complete: $ready/$total nodes restarted"; exit 0 ;;
      Failed) echo "Failed: $(get '{.status.rollout.message}')"; exit 1 ;;
    esac
    [[ "$phase $ready" != "$last" ]] && echo "$phase: $ready/$total nodes restarted"
    last="$phase $ready"
  fi
  sleep 5
done
echo "timed out after ${timeout}s"
exit 1
