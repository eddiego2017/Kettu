#!/usr/bin/env bash
# Checks an image of the daemon before it is pushed: its layout, its helpers, and that the daemon
# starts in it and listens on its port, as .github/workflows/docker.yml does for the official one.
#
#   tools/fork/check-image.sh <image> <version>
set -euo pipefail

image=$1
version=$2
here=$(cd "$(dirname "$0")" && pwd)
name="kettu-check-$$"
trap 'docker rm -f "$name" > /dev/null 2>&1 || true' EXIT

actual=$(docker run --rm "$image" --version)
if [ "$actual" != "$version" ]; then
  echo "kettu --version says '$actual', expected '$version'" >&2
  exit 1
fi

# A deployment copies these paths out of the image, and a build without Rust leaves helpers out
# with only a warning.
docker run --rm --entrypoint sh "$image" -euc '
  for path in LICENSE daemon/main.cjs daemon/quickjs.wasm viewers/document.js web/index.html; do
    test -f "/opt/kettu/$path" || { echo "/opt/kettu/$path is missing" >&2; exit 1; }
  done
  for path in bin/kettu node/bin/node \
    helpers/kettu-browser-host helpers/kettu-mcp-bridge helpers/scrcpy-server; do
    test -x "/opt/kettu/$path" || { echo "/opt/kettu/$path is missing" >&2; exit 1; }
  done
  # The Rust helpers link against the build runner, which is newer than the image.
  for helper in kettu-browser-host kettu-mcp-bridge; do
    if ldd "/opt/kettu/helpers/$helper" 2>&1 | grep "not found"; then
      echo "$helper does not load in the image" >&2
      exit 1
    fi
  done
  test -d /usr/local/lib/node_modules/npm
  /usr/local/bin/node --version
  /usr/local/bin/npm --version
'

docker run -d --name "$name" "$image" > /dev/null
# The remote host starts after the daemon first answers, so wait for the port itself.
for _ in $(seq 30); do
  if docker exec "$name" kettu direct 2> /dev/null | grep -q 'listen on port 4567\.'; then break; fi
  sleep 2
done
docker exec "$name" kettu status
docker exec "$name" kettu direct | grep 'listen on port 4567\.'
docker exec -i "$name" /opt/kettu/node/bin/node - < "$here/plugin-host-check.cjs"
echo "The image passed its checks"
