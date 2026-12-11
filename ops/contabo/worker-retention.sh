#!/usr/bin/env bash
# Sourced by the installed deployer while it holds the deployment lock.

ojp_worker_root_ok() {
  local base=$1 path=$2 name=${2##*/}
  [[ "$path" == "$base/$name" && "$name" =~ ^ojp-worker-([a-f0-9]{7}|[a-f0-9]{40})$ ]] &&
    [ -d "$path" ] && [ "$(realpath -e -- "$path")" = "$path" ] &&
    [ "$(stat -c '%u' -- "$path")" = 0 ] &&
    [ -x "$path/usr/bin/ojp-bwrap.real" ] && [ -f "$path/app/scripts/judge-worker.ts" ]
}

ojp_worker_retired_roots() {
  local base=$1 live=$2 previous=$3 repository=$4 live_sha=$5 path suffix commit
  for path in "$base"/ojp-worker-*; do
    [ -e "$path" ] || continue
    [[ "$path" != "$live" && "$path" != "$previous" ]] || continue
    ojp_worker_root_ok "$base" "$path" || continue
    suffix=${path##*/ojp-worker-}
    # A newer prepared candidate, or an unknown checkout, is not an old release.
    commit=$(git -C "$repository" rev-parse --verify --quiet "$suffix^{commit}") || continue
    git -C "$repository" merge-base --is-ancestor "$commit" "$live_sha" || continue
    printf '%s\n' "$path"
  done
}

ojp_worker_references() {
  local dir rc ids proc ns link inode
  local -a containers
  local -A seen_namespace=()
  for dir in /etc/systemd/system /run/systemd/system /run/systemd/transient /usr/lib/systemd/system; do
    [ -d "$dir" ] || continue
    rc=0
    grep -rhE --include='*.service' --include='*.conf' --include='*.mount' --include='*.automount' '/opt/ojp-worker-[a-f0-9]' "$dir" || rc=$?
    [ "$rc" -le 1 ] || return 1
  done
  findmnt -rn -o TARGET,SOURCE,FSROOT || return 1
  ids=$(docker ps -aq) || return 1
  if [ -n "$ids" ]; then
    mapfile -t containers <<<"$ids"
    docker inspect --format '{{range .Mounts}}{{println .Source}}{{end}}' "${containers[@]}" || return 1
  fi
  for proc in /proc/[0-9]*; do
    for link in root cwd exe; do
      readlink "$proc/$link" || true
    done
    if inode=$(stat -Lc '%d:%i' "$proc/root"); then printf 'root-inode=%s\n' "$inode"; fi
    ns=$(readlink "$proc/ns/mnt") || continue
    [ -z "${seen_namespace[$ns]:-}" ] || continue
    rc=0
    grep -F '/opt/ojp-worker-' "$proc/mountinfo" || rc=$?
    if [ "$rc" -gt 1 ]; then
      [ ! -d "$proc" ] || return 1
    else
      seen_namespace[$ns]=1
    fi
  done 2>/dev/null
}

ojp_previous_worker_root() {
  local release=$1
  if [ -f "$release/previous-worker-root" ]; then
    cat -- "$release/previous-worker-root"
  elif [ -f "$release/worker.old" ]; then
    # Bootstrap existing releases from the exact unit used for rollback.
    sed -n 's/^RootDirectory=//p' "$release/worker.old"
  else
    return 1
  fi
}

ojp_remove_retired_worker_roots() {
  local base=$1 live=$2 previous=$3 plan=$4 candidates=$5 refs=$6 path inode
  while IFS= read -r path; do
    ojp_worker_root_ok "$base" "$path" && [[ "$path" != "$live" && "$path" != "$previous" ]] || return 1
    inode=$(stat -Lc '%d:%i' "$path") || return 1
    if [[ "$refs" == *"$path"* || $'\n'"$refs"$'\n' == *$'\n'"root-inode=$inode"$'\n'* ]]; then
      printf 'Skipping referenced worker root: %s\n' "$path" >&2
      continue
    fi
    if [ "$plan" = yes ]; then
      printf 'Would remove worker root: %s\n' "$path"
      continue
    fi
    ionice -c3 nice -n 15 rm -rf --one-file-system -- "$path" || return 1
    [ ! -e "$path" ] || return 1
    printf 'Removed old worker root: %s\n' "$path"
  done <<<"$candidates"
}

ojp_prune_worker_roots() {
  local state=$1 live_sha=$2 unit=$3 web=$4 plan=$5
  local live="/opt/ojp-worker-$live_sha" previous candidates refs mainpid release switching live_inode pid_inode prev_sha
  release="$state/releases/$live_sha"
  previous=$(ojp_previous_worker_root "$release") || return 1
  ojp_worker_root_ok /opt "$live" && ojp_worker_root_ok /opt "$previous" && [ "$live" != "$previous" ] || return 1
  prev_sha=$(git -C "$state/source.git" rev-parse --verify --quiet "${previous##*/ojp-worker-}^{commit}") || return 1
  [ "$prev_sha" != "$live_sha" ] && git -C "$state/source.git" merge-base --is-ancestor "$prev_sha" "$live_sha" || return 1
  [ "$(cat "$state/current-sha")" = "$live_sha" ] && [ ! -e "$state/needs-recovery" ] || return 1
  switching=$(find "$state/releases" -mindepth 2 -maxdepth 2 -name switching -print -quit) || return 1
  [ -z "$switching" ] || return 1
  [ "$(systemctl is-active "$unit")" = active ] && [ "$(systemctl show "$unit" -P RootDirectory)" = "$live" ] || return 1
  mainpid=$(systemctl show "$unit" -P MainPID) || return 1
  [[ "$mainpid" =~ ^[1-9][0-9]*$ ]] || return 1
  pid_inode=$(stat -Lc '%d:%i' "/proc/$mainpid/root") || return 1
  live_inode=$(stat -Lc '%d:%i' "$live") || return 1
  [ "$pid_inode" = "$live_inode" ] || return 1
  [ "$(docker inspect "$web" --format '{{.Config.Image}} {{.State.Health.Status}}')" = "ojp-release:$live_sha healthy" ] || return 1

  candidates=$(ojp_worker_retired_roots /opt "$live" "$previous" "$state/source.git" "$live_sha") || return 1
  if [ -z "$candidates" ]; then
    if [ "$plan" = yes ]; then printf 'Keeping %s and %s\nNo old worker roots eligible\n' "$live" "$previous"; fi
    return 0
  fi
  refs=$(ojp_worker_references) || return 1
  printf 'Keeping %s and %s\n' "$live" "$previous"
  ojp_remove_retired_worker_roots /opt "$live" "$previous" "$plan" "$candidates" "$refs"
}
