#!/usr/bin/env bash
# Generates the synthetic test clips from tools/test-clips.json (Linux/macOS). Usage: make-test-clips.sh <out-dir> [group]
set -euo pipefail
OUT="${1:?output dir}"; GROUP="${2:-}"; HERE="$(cd "$(dirname "$0")" && pwd)"
python3 - "$HERE" "$OUT" "$GROUP" <<'PY'
import json, os, subprocess, sys, shutil
here, out, group = sys.argv[1], sys.argv[2], sys.argv[3]
spec = json.load(open(os.path.join(here, 'test-clips.json'), encoding='utf-8'))
subs = os.path.join(here, 'test-clips', 'subs')
for c in spec['clips']:
    if group and c['group'] != group: continue
    dst = os.path.join(out, c['path']); os.makedirs(os.path.dirname(dst), exist_ok=True)
    cmd = ['ffmpeg', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', c['video'], '-f', 'lavfi', '-i', c['audio']]
    for s in c.get('embed_subs', []): cmd += ['-i', os.path.join(subs, s)]
    if c.get('embed_subs') and not c.get('explicitMap'):
        cmd += ['-map', '0:v', '-map', '1:a'] + sum([['-map', str(i + 2)] for i in range(len(c['embed_subs']))], [])
    cmd += ['-t', str(c['seconds'])] + c['args'] + [dst]
    r = subprocess.run(cmd)
    print(('ok   ' if r.returncode == 0 else 'FAIL ') + c['path'])
    for name, src in c.get('sidecars', {}).items(): shutil.copyfile(os.path.join(subs, src), os.path.join(os.path.dirname(dst), name))
PY
