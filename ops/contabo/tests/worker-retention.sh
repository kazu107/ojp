#!/usr/bin/env bash
set -Eeuo pipefail

[[ $EUID = 0 ]] || { echo 'Run as root in a disposable Linux environment to exercise ownership checks.' >&2; exit 1; }
source "$(dirname "$0")/../worker-retention.sh"
tmp=$(realpath -e "$(mktemp -d /tmp/ojp-worker-retention-test.XXXXXX)")
[[ "$tmp" =~ ^/tmp/ojp-worker-retention-test\.[a-zA-Z0-9]+$ ]]
trap 'rm -rf --one-file-system -- "$tmp"' EXIT
base="$tmp/roots"
repo="$tmp/repo"
mkdir "$base"
git init -q "$repo"
commit() {
  git -C "$repo" -c user.name=fixture -c user.email=fixture@example.invalid -c commit.gpgsign=false commit --allow-empty -qm "$1" || return 1
  git -C "$repo" rev-parse HEAD
}
make_root() {
  mkdir -p "$1/usr/bin" "$1/app/scripts"
  touch "$1/usr/bin/ojp-bwrap.real" "$1/app/scripts/judge-worker.ts"
  chmod +x "$1/usr/bin/ojp-bwrap.real"
}
old_commit=$(commit old)
old="$base/ojp-worker-${old_commit:0:7}"
by_mount="$base/ojp-worker-$(commit mounted)"
by_inode="$base/ojp-worker-$(commit process)"
link="$base/ojp-worker-$(commit symlink)"
previous="$base/ojp-worker-$(commit previous)"
current=$(commit current)
live="$base/ojp-worker-$current"
future="$base/ojp-worker-$(commit future)"
unknown="$base/ojp-worker-ffffffffffffffffffffffffffffffffffffffff"
for root in "$old" "$by_mount" "$by_inode" "$previous" "$live" "$future" "$unknown"; do make_root "$root"; done
ln -s "$old" "$link"
mkdir "$base/ojp-worker-not-managed"

candidates=$(ojp_worker_retired_roots "$base" "$live" "$previous" "$repo" "$current" | sort)
expected=$(printf '%s\n' "$old" "$by_mount" "$by_inode" | sort)
test "$candidates" = "$expected"
refs=$(printf '%s\nroot-inode=%s' "$by_mount/var/tmp" "$(stat -Lc '%d:%i' "$by_inode")")

plan=$(ojp_remove_retired_worker_roots "$base" "$live" "$previous" yes "$candidates" "$refs" 2>/dev/null)
test "$plan" = "Would remove worker root: $old"
test -d "$old"
# The removal step itself must still reject forged protected or noncanonical paths.
if ojp_remove_retired_worker_roots "$base" "$live" "$previous" no "$live" ''; then exit 1; fi
if ojp_remove_retired_worker_roots "$base" "$live" "$previous" no "$link" ''; then exit 1; fi
ojp_remove_retired_worker_roots "$base" "$live" "$previous" no "$candidates" "$refs"
test ! -e "$old"
for root in "$by_mount" "$by_inode" "$previous" "$live" "$future" "$unknown"; do test -d "$root"; done
test -L "$link"

mkdir "$tmp/release"
printf '[Service]\nRootDirectory=%s\n' "$previous" >"$tmp/release/worker.old"
test "$(ojp_previous_worker_root "$tmp/release")" = "$previous"
printf '%s\n' "$live" >"$tmp/release/previous-worker-root"
test "$(ojp_previous_worker_root "$tmp/release")" = "$live"
echo 'Worker retention tests passed.'
