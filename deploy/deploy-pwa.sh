#!/bin/sh
# Builds the PWA and makes it the live release of jot.service.
#
#   yarn deploy:pwa
#
# JOT_RELEASES  where releases live (default: ~/.local/share/jot). jot.service
#               serves $JOT_RELEASES/current.
#
# The browser extension's published files (`yarn extension`) live in
# $JOT_RELEASES/extension and are copied into each release as /extension/.
#
# The build writes dist/pwa, which nothing serves. Only a finished build is
# copied into a new release directory, and `current` moves to it with one
# rename, so a failed build leaves the live site untouched. The three newest
# releases are kept; to roll back, point `current` at an older one and
# restart the unit.

set -eu

cd "$(dirname "$0")/.."
releases="${JOT_RELEASES:-$HOME/.local/share/jot}"

yarn build:pwa
test -f dist/pwa/index.html

mkdir -p "$releases"
release="$releases/$(date +%Y%m%d-%H%M%S)"
rm -rf "$release.tmp"
cp -a dist/pwa "$release.tmp"
if [ -d "$releases/extension" ]; then cp -a "$releases/extension" "$release.tmp/extension"; fi
mv "$release.tmp" "$release"

ln -sfn "$release" "$releases/current.new"
mv -T "$releases/current.new" "$releases/current"

systemctl --user restart jot.service

ls -1d "$releases"/[0-9]*-[0-9]* | grep -v '\.tmp$' | sort | head -n -3 | xargs -r rm -rf --
echo "jot: deployed $release"
