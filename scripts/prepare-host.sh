#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 1 || $1 != /* || -e $1 || -L $1 ]]; then
  echo 'Usage: scripts/prepare-host.sh <new absolute checkout path>' >&2
  exit 2
fi

repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
checkout=$1
upstream=https://github.com/getpaseo/paseo.git
revision=57bdc689cc2db3b310e3588cf535137114a317d4

git -c advice.detachedHead=false clone --depth 1 --branch v0.18.1 "$upstream" "$checkout"
if [[ $(git -C "$checkout" rev-parse HEAD) != "$revision" ]]; then
  echo "Expected Paseo $revision" >&2
  exit 1
fi

for patch in "$repo"/patches/*.patch; do
  git -C "$checkout" apply --index "$patch"
done

plugin="$repo/plugins/composer-enhancement"
test -f "$plugin/paseo-plugin.json"
mkdir "$checkout/composer-enhancement-plugin"
tar -C "$plugin" --exclude=node_modules --exclude=.git -cf - . |
  tar -C "$checkout/composer-enhancement-plugin" -xf -
