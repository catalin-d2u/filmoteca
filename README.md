# Filmoteca – household media player (iOS/iPadOS + LG webOS)

Plays media from the USB stick in a TP-Link Archer AX73 and resumes to the second across devices.
Media and viewing history never leave the home network. Media files are only read; all app data lives in
`HouseholdPlayer/` on the share.

Romanian quick start: [docs/ro/ghid-rapid.md](docs/ro/ghid-rapid.md). iPhone/iPad without a Mac: [docs/ro/instalare-iphone-ipad.md](docs/ro/instalare-iphone-ipad.md). LG TVs step by step: [docs/ro/instalare-televizor-lg.md](docs/ro/instalare-televizor-lg.md). Home test sheet: [docs/ro/fisa-test-acasa.md](docs/ro/fisa-test-acasa.md).
Compatibility table: [docs/compatibility.md](docs/compatibility.md).

## Layout

| Path | What |
|---|---|
| `core/` | Shared JS core (ES5-safe, runs in the webOS app, the webOS service on Node 12/16, and tests): media identity, versioned share store with HLC, resume/conflict rules, file-name parsing, subtitles (SRT/ASS/VTT → WebVTT, cp1250 and cedilla fixes), DLNA parsing, MKV track probe, write-path probe, redaction. Test vectors in `core/vectors/` are shared with Swift. |
| `webos/app/` | LG web app: setup, profiles, poster rows, detail and seasons, player (`<video>` over DLNA HTTP), diagnostics. Remote-first spatial navigation. |
| `webos/service/` | webOS JS service: SSDP, DLNA SOAP (avoids CORS), HTTP Range fingerprinting, SMB2 with NTLMv2 and FTP access to the share, restricted to `HouseholdPlayer/` for writes. |
| `ios/` | Universal SwiftUI app (XcodeGen), MobileVLCKit playback, AMSMB2 share access, Keychain secrets. `ios/HouseholdCore` is the Swift port of the core, tested against the same vectors. |
| `tools/` | Windows PowerShell scripts (router probe, .ipk build, test clips), Linux equivalents, dev server with fake DLNA, browser E2E, compatibility table generator. |
| `.github/workflows/` | `ci.yml` (core + service tests, Node 12 smoke, .ipk artifact); `ios.yml` (manual: unsigned .ipa for Sideloadly, simulator build, or signed device build with secrets; TestFlight upload off by default). |

## Key design points

- **Media ID** `f1_<sha256(size, first 64 KiB, last 64 KiB)>` – identical over SMB range reads and DLNA HTTP Range, so the two routes reconcile without path matching.
- **Store**: one immutable file per save, `HouseholdPlayer/v1/<collection>/<key>~<hlc>.json`, with a checksum. Corrupt or partial files are skipped. No reliance on rename semantics. Compaction keeps the newest 4.
- **Conflicts**: hybrid logical clocks. A device must have *observed* the current record before it can supersede it, so an old tablet coming back online cannot overwrite a newer TV session, and a rewind is still a valid newer save. The largest position never wins by default.
- **Save cadence**: every 10 s while playing, on pause/stop/completed seek, flush on background, refresh on foreground. Offline saves are queued and retried.

## Running the tests

```sh
cd core && node --test test/*.test.js                 # 29 tests
cd webos/service && npm install && node --test test/*.test.js   # needs a Samba share, see test/integration.test.js
node tools/dev/e2e-webos.js                           # browser E2E of the acceptance flow (Playwright)
cd ios/HouseholdCore && swift test                    # macOS only (CI)
```

## Status (milestone 1)

Verified here: core logic and scenarios, the SMB path against real Samba (SMB2/NTLMv2) on Node 12 and 16,
the DLNA flow against a simulated server, the full acceptance flow in a browser, `.ipk` packaging.
Swift core tests pass on Linux CI and the iOS app compiles on macOS CI (unsigned .ipa). Not yet verified: the PowerShell scripts, and everything on the real
TVs, router, iPhone and iPad.
