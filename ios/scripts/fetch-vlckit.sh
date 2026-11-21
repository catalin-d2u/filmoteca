#!/usr/bin/env bash
# Downloads the official prebuilt MobileVLCKit xcframework (VideoLAN's binary packaging used by Carthage).
# Pin with VLCKIT_VERSION=3.7.3 (default: newest 3.x listed). Output: ios/Frameworks/MobileVLCKit.xcframework
set -euo pipefail
cd "$(dirname "$0")/.."
JSON_URL="https://code.videolan.org/videolan/VLCKit/raw/master/Packaging/MobileVLCKit.json"
mkdir -p Frameworks build/vlckit
curl -fsSL "$JSON_URL" -o build/vlckit/index.json
VER="${VLCKIT_VERSION:-$(python3 -c 'import json;d=json.load(open("build/vlckit/index.json"));v=[k for k in d if k.startswith("3.")];v.sort(key=lambda s:[int(x) if x.isdigit() else -1 for x in s.replace("b",".-1.").split(".")]);print(v[-1])')}"
URL="$(python3 -c "import json,sys;print(json.load(open('build/vlckit/index.json'))[sys.argv[1]])" "$VER")"
echo "MobileVLCKit $VER from $URL"
curl -fSL "$URL" -o build/vlckit/pkg
case "$URL" in
  *.zip) (cd build/vlckit && unzip -q -o pkg) ;;
  *) (cd build/vlckit && tar xf pkg) ;;
esac
FW="$(find build/vlckit -maxdepth 4 -name 'MobileVLCKit.xcframework' -type d | head -1)"
[ -n "$FW" ] || { echo "MobileVLCKit.xcframework not found in package" >&2; exit 1; }
rm -rf Frameworks/MobileVLCKit.xcframework && cp -R "$FW" Frameworks/
echo "$VER" > Frameworks/MobileVLCKit.version
find build/vlckit -maxdepth 3 -iname 'COPYING*' -exec cp {} Frameworks/MobileVLCKit-LICENSE.txt \; || true
