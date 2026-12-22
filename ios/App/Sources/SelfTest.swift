#if DEBUG
import SwiftUI
import UIKit
import Network
import HouseholdCore

/// Checks of the app itself, run by CI in the simulator with the launch argument -selfTest: the iOS twin of the TV's
/// tools/dev/e2e-stress.js. It uses the real player (VLC, with the clip tools/ci/fixtures/subsize.mkv copied to
/// Documents), the real record store and progress rules, and a share in memory that can be slow, fail or disappear.
/// Each check prints "SELFTEST PASS name" or "SELFTEST FAIL name: why", and at the end "SELFTEST DONE passed/total";
/// the same lines go to Documents/selftest.txt, which the workflow reads. Not part of the Release build.
enum SelfTestFlag { static let on = CommandLine.arguments.contains("-selfTest") }

@MainActor
final class SelfTest: ObservableObject {
    @Published var lines: [String] = []
    /// The player under test, on screen so VLC has a view to draw in.
    @Published var pc: PlayerController?
    private var passed = 0, total = 0
    /// Every player of the run stays alive: libVLC must not free a player that is still stopping.
    private var keep: [PlayerController] = []
    private let out: URL
    let clip: URL?
    let pid = "selftest01"

    init() {
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        out = docs.appendingPathComponent("selftest.txt")
        try? FileManager.default.removeItem(at: out)
        let c = docs.appendingPathComponent("subsize.mkv")
        clip = FileManager.default.fileExists(atPath: c.path) ? c : nil
    }

    func log(_ s: String) {
        print(s); fflush(stdout)
        lines.append(s)
        let d = Data((s + "\n").utf8)
        if let h = try? FileHandle(forWritingTo: out) { h.seekToEndOfFile(); h.write(d); try? h.close() } else { try? d.write(to: out) }
    }
    func check(_ name: String, _ body: () async -> String?) async {
        total += 1
        let t0 = Date()
        if let why = await body() { log("SELFTEST FAIL \(name): \(why)") } else {
            passed += 1
            log("SELFTEST PASS \(name) (\(Int(Date().timeIntervalSince(t0) * 1000)) ms)")
        }
        pc?.leave(); pc = nil
    }

    func runAll() async {
        try? await Task.sleep(nanoseconds: 1_000_000_000)
        log("SELFTEST START clip=\(clip != nil)")
        await check("damaged settings on this device do not stop the app") { await self.damagedSettings() }
        await check("router address typos are refused, file names with # ? % play") { self.badHosts() }
        await check("corrections with odd episode numbers") { self.oddCorrections() }
        await check("1500 titles: library and home rows are quick and sorted once") { await self.bigLibrary() }
        await check("scan started twice walks the stick once") { await self.scanTwice() }
        await check("scan keeps the files of a folder that does not answer") { await self.scanFailingFolder() }
        await check("a clip plays and its spot is saved") { await self.playsAndSaves() }
        await check("a subtitle file the stick does not answer at first: the episode starts anyway and the file comes a few seconds later") { await self.lateSidecar() }
        await check("Back while an episode is starting: nothing plays after") { await self.leaveWhileStarting() }
        await check("Back while the next episode is starting: nothing plays after") { await self.nextThenLeave() }
        await check("next episode tapped twice opens it once") { await self.doubleNext() }
        await check("Back answers at once on a slow stick, the spot is kept") { await self.slowBack() }
        await check("stick gone while watching: the spot is saved when it returns") { await self.stickGoneAndBack() }
        await check("play after pause does not wait for a slow stick") { await self.playDoesNotWait() }
        await check("skip intro tapped: the button goes away, more taps do nothing, going back brings it again") { await self.skipIntroOnce() }
        await check("recap from the first second, then the intro: one tap each, a quick second tap does not skip the intro") { await self.skipRecapThenIntro() }
        await check("IMDb: ratings file unpacked on the phone, shared record read from the stick, 0.3.6 lookups still read") { await self.ratingsAndOldLookups() }
        await check("profile faces: every face is in the app, old animal ids draw their face, a new profile gets an unused one") { self.avatarFaces() }
        await check("edit a profile over what the stick has; a deleted one leaves the list and its record stays") { await self.editAndDeleteProfile() }
        await check("an episode marked seen and not seen; \"Scoate din Continuă\" keeps the spot and playing brings it back") { await self.marks() }
        await check("looks for new episodes by itself after 6 hours, and waits 30 minutes after a scan that failed") { await self.quietRescan() }
        await check("signature expiry read from the provisioning profile; the notice shows only on the last day") { self.signingExpiry() }
        await check("Pentru tine, Descoperă, Lista mea: the TV's code runs in JavaScriptCore (texts, categories, the stick, no key file)") { await self.jsCore() }
        await check("away from home: a cold start shows the kept profiles at once and never waits for the stick") { await self.awayFromHome() }
        await check("download over HTTP with its subtitle file, watched away from home, the spot reaches the stick at home") { await self.downloadForTheRoad() }
        await check("download without a media server: copied from the shared folder, goes on after the stick stopped answering") { await self.downloadOverShare() }
        await check("a downloaded episode starts at once when the stick does not answer (another Wi-Fi)") { await self.downloadedOnOtherWifi() }
        await check("a downloaded episode watched to the end deletes itself, and only then") { await self.downloadDeletesItself() }
        await check("app language: Română by default, English after picking it in Settings, back to Română") { self.language() }
        log("SELFTEST DONE \(passed)/\(total)")
    }

    // MARK: helpers
    func jsCore() async -> String? {
        let js = JSCore.shared
        do {
            _ = try await js.call("setLang", ["ro"])
            guard let all = try await js.call("strings") as? [String: Any], (all["ro"] as? [String: Any])?["forYou"] as? String == "Pentru tine",
                  (all["en"] as? [String: Any])?["forYou"] as? String == "For you" else { return "texts" }
            guard let s = try await js.call("discSetup") as? [String: Any], let chips = s["chips"] as? [[String: Any]], chips.count >= 5,
                  chips.contains(where: { $0["label"] as? String == "Netflix" }), (s["genres"] as? [Any])?.count ?? 0 >= 10 else { return "categories" }
            guard (try await js.call("listCount", ["selftest1"]) as? NSNumber)?.intValue == 0 else { return "list count" }
            guard (try await js.call("arrived", ["selftest1"]) as? [Any])?.isEmpty == true else { return "arrived" }
            guard (try await js.call("myList", ["selftest1"]) as? [Any])?.isEmpty == true else { return "my list" }
            guard chips.first?["ticket"] as? Bool == true, (try await js.call("cineProgramme", ["none", NSNull()]) as? [String: Any])?["none"] is String else { return "cinema" }
            // nothing watched and no tmdb-key.txt: the page says so, without asking the internet
            guard let p = try await js.call("forYouCompute", ["selftest1", [String: Any]()]) as? [String: Any], (p["empty"] as? String)?.isEmpty == false else { return "empty page" }
            do { _ = try await js.call("noSuchCall"); return "a missing call answered" } catch {}
        } catch { return "error: \(error.localizedDescription)" }
        return nil
    }
    func language() -> String? {
        let before = AppLanguage.code
        defer { AppLanguage.set(before) }
        AppLanguage.set("ro")
        let m = AppModel()
        guard m.language == "ro", L("Continuă vizionarea", "Continue watching") == "Continuă vizionarea", formatRemaining(15 * 60_000) == "15 min rămase" else { return "not Romanian by default" }
        m.language = "en"
        guard AppLanguage.isEnglish, UserDefaults.standard.string(forKey: AppLanguage.key) == "en" else { return "English not saved" }
        guard L("Continuă vizionarea", "Continue watching") == "Continue watching", formatRemaining(15 * 60_000) == "15 min left" else { return "texts still Romanian" }
        guard HomeRows.rows([], kind: { _ in "show" }).isEmpty else { return "rows" }
        m.language = "ro"
        guard !AppLanguage.isEnglish, L("Redă", "Play") == "Redă" else { return "not back to Romanian" }
        return nil
    }
    func makeModel(_ share: FakeShare) async -> AppModel {
        let m = AppModel()
        await m.use(share: share)
        m.profile = ["profileId": pid, "name": "Test", "avatar": "fox", "color": "#e5484d"]
        return m
    }
    static func bytes(_ seed: String, _ n: Int) -> Data {
        var x: UInt64 = seed.utf8.reduce(UInt64(1469598103934665603)) { ($0 ^ UInt64($1)) &* 1099511628211 }
        var d = Data(count: n)
        for i in 0..<n { x = x &* 6364136223846793005 &+ 1442695040888963407; d[i] = UInt8(truncatingIfNeeded: x >> 33) }
        return d
    }
    static let episodes = (1...4).map { "Seriale/Serial Test/Season 1/Serial.Test.S01E0\($0).mkv" }
    struct Fixture { let share: FakeShare; let m: AppModel }
    /// A model on a fresh share with four episodes, scanned. The title's saved subtitle delay is damaged on purpose
    /// (the player used to overflow on it).
    func libraryModel() async -> Fixture? {
        UserDefaults.standard.removeObject(forKey: "hh.ids"); UserDefaults.standard.removeObject(forKey: "hh.library")
        let share = FakeShare(clip: clip)
        for p in Self.episodes { share.put(p, Self.bytes(p, 3000)) }
        let m = await makeModel(share)
        _ = try? await m.scan { _ in }
        guard m.library.byItem.count == Self.episodes.count, let e = episode(m, 1) else { return nil }
        UserDefaults.standard.set(Int.max, forKey: "hh.subDelay." + e.titleKey)
        return Fixture(share: share, m: m)
    }
    func episode(_ m: AppModel, _ n: Int) -> Entry? { m.library.byItem.values.first { $0.file.path == Self.episodes[n - 1] } }
    func newPlayer() async -> PlayerController {
        pc?.leave()
        let p = PlayerController()
        pc = p
        keep.append(p)
        try? await Task.sleep(nanoseconds: 300_000_000)   // the view appears and gives VLC its surface
        return p
    }
    /// "Bcd"-style name from a number, so titles differ by letters (numbers in names are read as episodes or years).
    static func letters(_ i: Int) -> String {
        let a = Array("abcdefghij")
        return "Q" + String(String(i).map { a[Int(String($0))!] })
    }
    func sleep(_ ms: Int) async { try? await Task.sleep(nanoseconds: UInt64(max(0, ms)) * 1_000_000) }
    func waitFor(_ seconds: Double, _ cond: () -> Bool) async -> Bool {
        let end = Date().addingTimeInterval(seconds)
        while Date() < end { if cond() { return true }; await sleep(100) }
        return cond()
    }
    func record(_ m: AppModel, _ e: Entry) async -> Record? {
        guard let s = m.store, let col = try? ProgressRules.collection(pid) else { return nil }
        return try? await s.get(col, e.id)
    }
    func pendingKeys() -> [String] { Array((UserDefaults.standard.dictionary(forKey: "hh.pending") ?? [:]).keys) }

    // MARK: settings and input
    func avatarFaces() -> String? {
        for id in Avatars.ids {
            guard let img = UIImage(named: "Avatar-" + id) else { return "no drawing for \(id)" }
            if img.size.width * img.scale < 300 { return "drawing for \(id) is only \(img.size.width * img.scale) px" }
        }
        for id in Avatars.winter where UIImage(named: "Avatar-" + id + "-winter") == nil { return "no winter picture for \(id)" }
        for old in Avatars.legacy.keys where UIImage(named: "Avatar-" + Avatars.resolve(old)) == nil { return "old id \(old) draws nothing" }
        let pick = Avatars.suggest([["avatar": "fox", "color": Avatars.colors[0]], ["avatar": "cat", "color": Avatars.colors[1]]])
        if pick.avatar != "cozy-cat" || pick.color != Avatars.colors[2] { return "suggested \(pick)" }
        return nil
    }
    // MARK: 0.3.9
    func editAndDeleteProfile() async -> String? {
        let m = await makeModel(FakeShare(clip: clip))
        guard let s = m.store else { return "no store" }
        do { try await m.createProfile(name: "Bunica", avatar: "owl", color: Avatars.colors[3]) } catch { return "create: \(error)" }
        guard let p = m.profiles.first(where: { $0["name"] as? String == "Bunica" }), let id = p["profileId"] as? String else { return "not listed after create" }
        // meanwhile another device saved a subtitle choice in the same record
        var other = p; other["prefs"] = ["subLang": "ro"]
        _ = try? await s.put("profiles", id, other)
        do { try await m.updateProfile(id, ["name": "  Bunica Ana  ", "avatar": "panda", "color": Avatars.colors[6]]) } catch { return "update: \(error)" }
        guard let r = try? await s.get("profiles", id) else { return "record gone" }
        guard r["name"] as? String == "Bunica Ana", r["avatar"] as? String == "bear", r["color"] as? String == Avatars.colors[6] else { return "saved \(r)" }
        guard (r["prefs"] as? Record)?["subLang"] as? String == "ro" else { return "the other device's choice was lost: \(r)" }
        guard r["createdAt"] != nil else { return "createdAt lost" }
        if (try? await m.updateProfile(id, ["name": "   "])) != nil { return "an empty name was saved" }
        m.profile = r
        do { try await m.deleteProfile(id) } catch { return "delete: \(error)" }
        guard let d = try? await s.get("profiles", id), (d["deleted"] as? Bool) == true, d["name"] as? String == "Bunica Ana" else { return "the record should stay, marked deleted" }
        guard !m.profiles.contains(where: { $0["profileId"] as? String == id }) else { return "still listed" }
        guard m.profile == nil else { return "the deleted profile is still the current one" }
        return nil
    }
    func marks() async -> String? {
        guard let f = await libraryModel(), let e1 = episode(f.m, 1), let e2 = episode(f.m, 2), let s = f.m.store else { return "library" }
        let m = f.m
        do { try await m.mark(e1, "markWatched") } catch { return "mark: \(error)" }
        guard (await record(m, e1))?["watched"] as? Bool == true, (m.progress[e1.id]?["watched"] as? Bool) == true else { return "not seen after the mark" }
        do { try await m.mark(e1, "markUnwatched") } catch { return "unmark: \(error)" }
        guard (await record(m, e1))?["watched"] as? Bool == false else { return "still seen after the second tap" }
        guard let sess = try? ProgressSession(store: s, profileId: pid, itemId: e2.id, durationMs: 1_400_000) else { return "session" }
        _ = try? await sess.start(); _ = try? await sess.pause(400_000)
        await m.refreshProgress()
        let lib = m.library
        func row() -> [String] { AppModel.continueRow(m.progress, lib).compactMap { $0["itemId"] as? String } }
        guard row() == [e2.id] else { return "row before: \(row())" }
        do { try await m.mark(e2, "hide") } catch { return "hide: \(error)" }
        guard row().isEmpty else { return "still in the row: \(row())" }
        guard let h = await record(m, e2), (h["hidden"] as? Bool) == true, ProgressRules.int64(h["positionMs"]) == 400_000 else { return "the spot was not kept" }
        guard let again = try? ProgressSession(store: s, profileId: pid, itemId: e2.id, durationMs: 1_400_000) else { return "session" }
        _ = try? await again.start(); _ = try? await again.pause(410_000)
        await m.refreshProgress()
        guard row() == [e2.id] else { return "not back after playing: \(row())" }
        return nil
    }
    func quietRescan() async -> String? {
        guard let f = await libraryModel() else { return "library" }
        let m = f.m, d = UserDefaults.standard
        if m.autoScanDue() { return "due right after a scan" }
        d.set(Date().addingTimeInterval(-7 * 3600), forKey: "hh.scannedAt")
        guard m.autoScanDue() else { return "not due after 7 hours" }
        let p = "Seriale/Serial Test/Season 1/Serial.Test.S01E05.mkv"
        f.share.put(p, Self.bytes(p, 3000))
        guard let n = await m.autoScan(), n == 1 else { return "the new episode was not found" }
        if m.autoScanDue() { return "due again right after" }
        d.set(Date().addingTimeInterval(-7 * 3600), forKey: "hh.scannedAt")
        f.share.failDirs = [""]
        if await m.autoScan() != nil { return "a scan of a stick that does not answer gave a result" }
        if m.autoScanDue() { return "tried again at once after a failure" }
        if !m.autoScanDue(now: Date().addingTimeInterval(31 * 60)) { return "not tried again after 30 minutes" }
        guard m.library.byItem.count == 5 else { return "\(m.library.byItem.count) files after the failed scan" }
        return nil
    }
    func signingExpiry() -> String? {
        var d = Data([0x30, 0x80, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x07, 0x02, 0xa0, 0x80, 0x00, 0xff])
        d += Data("<?xml version=\"1.0\" encoding=\"UTF-8\"?><plist version=\"1.0\"><dict><key>ExpirationDate</key><date>2026-12-01T12:20:00Z</date></dict></plist>".utf8)
        d += Data([0x00, 0xa1, 0x82])
        guard let e = Signing.expiry(provision: d), e == Date(timeIntervalSince1970: 1_796_127_600) else { return "expiry not read" }
        guard let tz = TimeZone(identifier: "Europe/Bucharest") else { return "time zone" }
        guard Signing.notice(expiry: e, now: e.addingTimeInterval(-30 * 3600), timeZone: tz) == nil else { return "notice two days before" }
        guard Signing.notice(expiry: e, now: e.addingTimeInterval(-20 * 3600), timeZone: tz)?.hasPrefix("Aplicația expiră mâine la 14:20.") == true else { return "no notice the day before" }
        guard Signing.dateText(e, timeZone: tz) == "1 dec. 2026, 14:20" else { return "date text \(Signing.dateText(e, timeZone: tz))" }
        // the simulator has no provisioning profile: no date and no notice
        let m = AppModel()
        guard m.signingExpiry == nil, m.expiryNotice == nil else { return "the simulator shows an expiry" }
        return nil
    }

    func awayFromHome() async -> String? {
        let d = UserDefaults.standard
        defer { Reach.shared.simulate(away: nil); for key in ["hh.share", "hh.profiles"] { d.removeObject(forKey: key) } }
        // the network rule: mobile data, a VPN over mobile data and no network are away; Wi-Fi, a cable, a VPN over Wi-Fi are home
        guard Reach.isAway(satisfied: true, wifi: false, wired: false, other: false, cellular: true),
              Reach.isAway(satisfied: true, wifi: false, wired: false, other: true, cellular: true),
              Reach.isAway(satisfied: false, wifi: true, wired: false, other: false, cellular: false),
              !Reach.isAway(satisfied: true, wifi: true, wired: false, other: false, cellular: false),
              !Reach.isAway(satisfied: true, wifi: true, wired: false, other: true, cellular: false),
              !Reach.isAway(satisfied: true, wifi: false, wired: true, other: false, cellular: false) else { return "network rule" }
        // a router that never answers (TEST-NET address): the attempt used to keep the screen on "Se conectează la stick…"
        d.set(try? JSONEncoder().encode(AppModel.ShareSettings(host: "192.0.2.1", share: "g")), forKey: "hh.share")
        d.set(JSON.data([["profileId": "p1", "name": "Cătălin", "avatar": "smile", "color": "#3e63dd"], ["profileId": "p2", "name": "Ana", "avatar": "cat", "color": "#d6409f"]]), forKey: "hh.profiles")
        Reach.shared.simulate(away: true)
        let m = AppModel()
        var t0 = Date()
        await m.loadProfiles()
        guard Date().timeIntervalSince(t0) < 1 else { return "waited \(Date().timeIntervalSince(t0)) s for the stick on mobile data" }
        guard m.profiles.count == 2, !m.connecting, !m.isConnected else { return "kept profiles not shown (\(m.profiles.count)), connecting \(m.connecting)" }
        guard m.away, m.status == m.awayText else { return "away not said on the profile screen: \(m.status)" }
        await m.select(m.profiles[0])
        guard m.profile?["name"] as? String == "Cătălin" else { return "a kept profile could not be picked" }
        // on Wi-Fi the attempt starts; leaving the Wi-Fi meanwhile ends the wait at once (the attempt alone would take 12 s)
        Reach.shared.simulate(away: false)
        let m2 = AppModel()
        t0 = Date()
        let waiting = Task { await m2.ensureConnected() }
        try? await Task.sleep(for: .milliseconds(600))
        guard m2.connecting else { return "no attempt on Wi-Fi" }
        Reach.shared.simulate(away: true); m2.reachChanged(true)
        let ok = await waiting.value
        guard !ok, Date().timeIntervalSince(t0) < 2.5 else { return "the attempt kept waiting after leaving the Wi-Fi (\(Date().timeIntervalSince(t0)) s)" }
        try? await Task.sleep(for: .milliseconds(100))
        guard !m2.connecting, m2.status == m2.awayText else { return "still connecting after leaving the Wi-Fi" }
        return nil
    }
    // MARK: downloads
    /// The four episodes as real videos: the clip plus an empty Matroska element, so each one has its own content.
    func roadModel(subtitle: Bool = true) async -> Fixture? {
        guard let clip, let base = try? Data(contentsOf: clip) else { return nil }
        DownloadCenter.shared.resetForTest()
        for key in ["hh.ids", "hh.library", "hh.pending"] { UserDefaults.standard.removeObject(forKey: key) }
        let share = FakeShare(clip: clip)
        for (n, p) in Self.episodes.enumerated() { share.put(p, base + Data([0xEC, 0x84, 0, 0, 0, UInt8(n + 1)])) }
        if subtitle { share.put("Seriale/Serial Test/Season 1/Serial.Test.S01E01.ro.srt", Data("1\n00:00:00,500 --> 00:00:04,000\nPrima replică\n\n".utf8)) }
        let m = await makeModel(share)
        _ = try? await m.scan { _ in }
        return m.library.byItem.count == Self.episodes.count ? Fixture(share: share, m: m) : nil
    }
    func downloadForTheRoad() async -> String? {
        guard clip != nil else { return "no clip" }
        guard let f = await roadModel(), let e1 = episode(f.m, 1), let e2 = episode(f.m, 2) else { return "library" }
        let m = f.m, share = f.share, center = DownloadCenter.shared, meta = MetaService()
        defer { Reach.shared.simulate(away: nil); center.resetForTest(); m.dlnaLocation = "" }
        let server = TestMediaServer()
        for e in [e1, e2] { guard let d = try? await share.read(e.file.path) else { return "read" }; server.files.append((e.fileName, d)) }
        guard await server.start() else { return "the test's media server did not start" }
        defer { server.stop() }
        m.dlnaLocation = "http://127.0.0.1:\(server.port)/rootDesc.xml"
        // half seen on the TV, before the trip
        let tv = RecordStore(adapter: share, hlc: HLC(device: "tv"))
        guard let ts = try? ProgressSession(store: tv, profileId: pid, itemId: e1.id, durationMs: 60_000) else { return "session" }
        _ = try? await ts.start(); _ = try? await ts.stop(6_000)
        await m.refreshProgress()
        center.add([e1, e2], autoDelete: false, model: m, meta: meta)
        guard await waitFor(60, { center.ready.count == 2 }) else { return "not downloaded: \(center.items.map { "\($0.state) overSmb=\($0.overSmb) tries=\($0.tries)" }), served \(server.served)" }
        if center.items.contains(where: { $0.overSmb }) { return "came over the shared folder, not over HTTP (served \(server.served))" }
        guard await waitFor(10, { center.item(e1.id).map { center.missingSubs($0).isEmpty && !$0.subs.isEmpty } ?? false }) else { return "the subtitle file did not come" }
        // on the road
        share.offline = true
        Reach.shared.simulate(away: true); m.reachChanged(true)
        let p = await newPlayer()
        await p.open(e1, model: m, meta: nil, fromStart: false)
        guard p.offline, p.fromDevice else { return "offline \(p.offline), from the device \(p.fromDevice)" }
        guard await waitFor(12, { p.timeMs >= 7_500 }) else { return "did not go on from the TV's spot (time \(p.timeMs) ms)" }
        guard p.sidecarFiles.count == 1 else { return "\(p.sidecarFiles.count) subtitle files in the player" }
        p.leave()
        guard await waitFor(5, { ProgressRules.int64(m.progress[e1.id]?["positionMs"]) >= 7_000 }) else { return "the spot is not shown on the road: \(m.progress[e1.id] ?? [:])" }
        let seen = ProgressRules.int64(m.progress[e1.id]?["positionMs"])
        // a new start of the app on the road
        let m2 = AppModel(); m2.reachChanged(true)
        await m2.select(["profileId": pid, "name": "Test"])
        guard ProgressRules.int64(m2.progress[e1.id]?["positionMs"]) == seen else { return "after a restart on the road: \(m2.progress[e1.id] ?? [:]) instead of \(seen)" }
        // home again
        share.offline = false
        Reach.shared.simulate(away: false); m.reachChanged(false)
        await m.resumeFromBackground()
        guard let r = await record(m, e1), ProgressRules.int64(r["positionMs"]) == seen, r["device"] as? String == m.deviceId else { return "the stick has \(String(describing: await record(m, e1))) instead of \(seen)" }
        guard !pendingKeys().contains(pid + "|" + e1.id) else { return "the save still waits after it was delivered" }
        return nil
    }
    func downloadOverShare() async -> String? {
        guard clip != nil else { return "no clip" }
        guard let f = await roadModel(), let e = episode(f.m, 1) else { return "library" }
        let center = DownloadCenter.shared
        defer { center.resetForTest() }
        f.share.failReads = [e.file.path]
        center.add([e], autoDelete: false, model: f.m, meta: MetaService())
        guard await waitFor(20, { (center.item(e.id)?.tries ?? 0) >= 1 }) else { return "no attempt: \(center.items)" }
        if center.localVideo(e.id) != nil { return "counts as downloaded without its content" }
        f.share.failReads = []
        guard await waitFor(25, { center.localVideo(e.id) != nil }) else { return "not copied: \(center.items)" }
        do { try DownloadFiles.check(DownloadFiles.video(e.file), e.file) } catch { return "content: \(error)" }
        let dir = DownloadFiles.dir(e.id)
        center.remove([e.id])
        if FileManager.default.fileExists(atPath: dir.path) || center.localVideo(e.id) != nil { return "files left after deleting" }
        return nil
    }
    func downloadedOnOtherWifi() async -> String? {
        guard clip != nil else { return "no clip" }
        guard let f = await roadModel(), let e = episode(f.m, 1) else { return "library" }
        let center = DownloadCenter.shared
        defer { f.share.delayMs = 0; center.resetForTest() }
        center.add([e], autoDelete: false, model: f.m, meta: MetaService())
        guard await waitFor(25, { center.localVideo(e.id) != nil && !(center.item(e.id)?.subs.isEmpty ?? true) }) else { return "not downloaded: \(center.items)" }
        f.share.delayMs = 20_000
        let p = await newPlayer()
        let t0 = Date()
        Task { await p.open(e, model: f.m, meta: nil, fromStart: false) }
        guard await waitFor(9, { p.timeMs >= 300 }) else { return "waited for the stick (time \(p.timeMs) ms after \(Int(Date().timeIntervalSince(t0))) s)" }
        guard p.offline else { return "the viewing still counts on the stick" }
        guard await waitFor(15, { p.timeMs >= 8_000 }) else { return "did not play on (time \(p.timeMs) ms)" }
        p.leave()
        guard await waitFor(5, { self.pendingKeys().contains(self.pid + "|" + e.id) }) else { return "the spot was not kept on the device" }
        // opened again at once, while the stick is still being asked; then at home, before anything was delivered
        for home in [false, true] {
            if home { f.share.delayMs = 0 }
            let q = await newPlayer()
            Task { await q.open(e, model: f.m, meta: nil, fromStart: false) }
            guard await waitFor(12, { q.timeMs > 0 }) else { return "did not open again (home: \(home))" }
            guard q.timeMs >= 6_000 else { return "started again at \(q.timeMs) ms instead of about 8 s (home: \(home))" }
            if home && q.offline { return "at home, but the viewing does not count on the stick" }
            q.leave()
            await sleep(home ? 1500 : 500)
        }
        guard await waitFor(10, { !self.pendingKeys().contains(self.pid + "|" + e.id) }) else { return "the spot still waits at home" }
        guard let r = await record(f.m, e), ProgressRules.int64(r["positionMs"]) >= 6_000 else { return "the stick has \(String(describing: await record(f.m, e)))" }
        // a viewing whose last save ends late neither replaces nor clears the spot of the one after it
        let key = "zzzz0000|f1_late", m = f.m
        func body(_ s: String, _ pos: Int64) -> Record { ["profileId": "zzzz0000", "itemId": "f1_late", "sessionId": s, "positionMs": pos] }
        func spot() -> Int64 { ProgressRules.int64(m.waitingSaves()[key]?.body["positionMs"]) }
        defer { m.persistPending(key, [], "", session: "b") }
        m.persistPending(key, [(body("a", 1), 100)], "", session: "a")
        m.persistPending(key, [(body("b", 2), 200)], "", session: "b")
        m.persistPending(key, [(body("a", 3), 150)], "", session: "a")
        guard spot() == 2 else { return "an older viewing replaced a newer spot" }
        m.persistPending(key, [], "", session: "a")
        guard spot() == 2 else { return "an older viewing cleared a newer spot" }
        m.persistPending(key, [(body("b", 4), 300)], "", session: "b", offline: true)
        m.persistPending(key, [(body("b", 5), 310)], "", session: "b")
        guard m.waitingSaves()[key]?.offline == true else { return "a spot handed over at the end lost its mark" }
        m.persistPending(key, [], "", session: "b")
        guard m.waitingSaves()[key] == nil else { return "the spot stays after its own viewing delivered it" }
        return nil
    }
    func downloadDeletesItself() async -> String? {
        guard clip != nil else { return "no clip" }
        guard let f = await roadModel(subtitle: false), let e1 = episode(f.m, 1), let e2 = episode(f.m, 2) else { return "library" }
        let center = DownloadCenter.shared
        defer { center.resetForTest() }
        center.add([e1], autoDelete: true, model: f.m, meta: MetaService())
        center.add([e2], autoDelete: false, model: f.m, meta: MetaService())
        guard await waitFor(30, { center.ready.count == 2 }) else { return "not downloaded: \(center.items)" }
        for (e, finish) in [(e1, false), (e1, true), (e2, true)] {
            let p = await newPlayer()
            await p.open(e, model: f.m, meta: nil, fromStart: true)
            guard await waitFor(12, { p.timeMs >= 800 }) else { return "did not play" }
            if finish { await p.markCompleted() }
            p.leave()
            await sleep(5500)
            let there = center.localVideo(e.id) != nil, want = !(finish && e.id == e1.id)
            guard there == want else { return "\(e.fileName) finished=\(finish): on the device \(there)" }
        }
        guard (await record(f.m, e1))?["watched"] as? Bool == true else { return "not marked as watched" }
        return nil
    }
    func damagedSettings() async -> String? {
        let d = UserDefaults.standard
        d.set("junk", forKey: "hh.share"); d.set(Data([0xFF, 0x00, 0x7B]), forKey: "hh.library"); d.set(42, forKey: "hh.dlna")
        d.set(["a": 1, "b": [1, 2]] as [String: Any], forKey: "hh.ids"); d.set(Data("[1,2,{\"name\":5}]".utf8), forKey: "hh.profiles")
        d.set("x", forKey: "hh.subScale"); d.set(7, forKey: "hh.subPref.\(pid).serial test")
        let pendingJunk: [String: Any] = ["k1": 5, "k2": Data([1, 2, 3]), "k3": Data("{\"body\":{\"profileId\":5}}".utf8),
                                          "k4": Data("{\"body\":{\"profileId\":\"\(pid)\",\"itemId\":\"f1_x\",\"positionMs\":\"abc\"},\"createdAt\":1e300}".utf8)]
        d.set(pendingJunk, forKey: "hh.pending")
        // a delay far outside what the panel offers: the player multiplied it by 1000 and the overflow stopped the app
        d.set(Int.max, forKey: "hh.subDelay.selftest-title"); d.set(Int.min, forKey: "hh.subDelay.selftest-title2")
        let m = AppModel()
        guard m.library.byItem.isEmpty else { return "a damaged library cache was used" }
        guard m.share == AppModel.ShareSettings() else { return "damaged share settings were used" }
        await m.use(share: FakeShare(clip: clip))   // flushes the damaged leftovers
        await m.loadProfiles()
        guard PlayerController.savedDelay("selftest-title") == 60_000, PlayerController.savedDelay("selftest-title2") == -60_000 else {
            return "delay not kept in range: \(PlayerController.savedDelay("selftest-title"))"
        }
        guard PlayerController.sizes.contains(PlayerController.savedScale) else { return "subtitle size out of the list" }
        for key in ["hh.share", "hh.library", "hh.dlna", "hh.ids", "hh.profiles", "hh.subScale", "hh.pending"] { d.removeObject(forKey: key) }
        return nil
    }
    func badHosts() -> String? {
        let bad = ["", " ", "my router", "192.168.0.1/sda1", "smb://192.168.0.1", "http://x", "[::1", "a?b", "a#b", "ăîș", "🎬", "%%", "a@b", "\u{0}"]
        for h in bad where (try? SMBShareAdapter(host: h, share: "sda1", root: "", user: "", password: "", domain: "WORKGROUP")) != nil {
            return "accepted the address \(h.debugDescription)"
        }
        let good = ["192.168.0.1", "  192.168.0.1  ", "router.local", "192.168.0.1:445", "tplinkwifi.net"]
        for h in good {
            guard let a = try? SMBShareAdapter(host: h, share: "sda1", root: "Media", user: "u", password: "p@ss/word", domain: "WORKGROUP") else { return "refused \(h.debugDescription)" }
            for name in ["Filme/A#B ?%.mkv", "Seriale/Ș/E 01 (1).mkv", "x=z&w (2).mkv", "日本/🎬.mkv"] {
                guard let pb = try? a.playback(name, user: "u", password: "p@ss/word", domain: "WORKGROUP") else { return "no address for \(name)" }
                let u = pb.0, opts = pb.1
                guard u.path == "/sda1/Media/" + name else { return "address \(u.absoluteString) does not lead to \(name)" }
                guard !u.absoluteString.contains("p@ss"), opts.contains(":smb-pwd=p@ss/word") else { return "password placement" }
            }
        }
        return nil
    }
    func oddCorrections() -> String? {
        guard HomeRows.episodeList("1-99999999")?.count == 50 else { return "huge range not capped" }
        guard HomeRows.episodeList("5") == [5], HomeRows.episodeList("3-1") == [3], HomeRows.episodeList("2 - 3") == [2, 3] else { return "plain ranges" }
        guard HomeRows.episodeList("-") == nil, HomeRows.episodeList("abc") == nil, HomeRows.episodeList("") == nil else { return "junk gave episodes" }
        guard HomeRows.episodeList("99999999999999999999") == nil else { return "number past Int" }
        // a correction written elsewhere with an empty episode list (the TV keeps it as it is); used to stop the app
        let f = MediaFile(itemId: "f1_corr", path: "Seriale/Corr/Corr.S01E02.mkv", size: 10)
        let lib = Library(files: [f], corrections: ["f1_corr": Correction(season: 1, episodes: [])])
        guard let e = lib.byItem["f1_corr"] else { return "entry missing" }
        let meta = MetaService()
        var tm = TitleMeta(source: "tvmaze"); tm.episodes = ["s1e2": EpisodeMeta(name: "Doi")]; tm.absoluteOrder = ["s1e2"]
        meta.setForTest(e.titleKey, tm)
        _ = meta.episode(e); _ = Library.episodeLabel(e)
        meta.setForTest(e.titleKey, nil)
        return nil
    }
    func bigLibrary() async -> String? {
        var files = [MediaFile]()
        for i in 0..<1500 {
            for ep in 1...3 {
                let n = Self.letters(i)
                let p = i % 3 == 0 ? "Filme/Film \(n) (\(1950 + i % 70))/Film.\(n).\(1950 + i % 70).mkv" : "Seriale/Serial \(n)/Season 1/Serial.\(n).S01E0\(ep).mkv"
                files.append(MediaFile(itemId: "f1_big\(i)_\(ep)", path: p, size: 1_000_000 + Int64(i), mtime: 1_700_000_000_000 + Int64(i * 3 + ep)))
                if i % 3 == 0 { break }
            }
        }
        var t0 = Date()
        let lib = Library(files: files)
        let libMs = Date().timeIntervalSince(t0) * 1000
        guard lib.titles.count >= 1000 else { return "\(lib.titles.count) titles from 1500 names" }
        let m = AppModel()
        let meta = MetaService()
        m.library = lib
        var progress = [String: Record]()
        for (i, f) in files.enumerated() where i % 2 == 0 {
            let wall = String(1_795_300_000_000 + i)
            progress[f.itemId] = ["itemId": f.itemId, "positionMs": 120_000 + i, "durationMs": 1_400_000, "watched": false,
                                  "hlc": String(repeating: "0", count: 15 - wall.count) + wall + "-0000-ios"]
        }
        m.progress = progress
        let cache = HomeRows()
        t0 = Date()
        cache.update(m, meta)
        let rowsMs = Date().timeIntervalSince(t0) * 1000
        t0 = Date()
        for _ in 0..<200 { cache.update(m, meta) }   // redraws: the scan counter, a poster arriving, a tap
        let redrawMs = Date().timeIntervalSince(t0) * 1000
        log("  \(lib.titles.count) titles: library \(Int(libMs)) ms, rows \(Int(rowsMs)) ms, 200 redraws \(Int(redrawMs)) ms, rows sorted \(cache.builds)×")
        guard cache.builds == 1 else { return "rows sorted \(cache.builds) times for 200 redraws" }
        guard cache.continueItems.count == 30, cache.featured != nil else { return "continue row \(cache.continueItems.count), featured \(cache.featured == nil ? "none" : "ok")" }
        let names = cache.rows.first { $0.id == "shows" }?.titles.map { $0.title } ?? []
        let ro = Locale(identifier: "ro")
        guard zip(names, names.dropFirst()).allSatisfy({ $0.compare($1, locale: ro) != .orderedDescending }) else { return "shows row not in order" }
        guard libMs < 4000, rowsMs < 2500, redrawMs < 300 else { return "too slow: library \(Int(libMs)) ms, rows \(Int(rowsMs)) ms, redraws \(Int(redrawMs)) ms" }
        m.progress[files[1].itemId] = ["itemId": files[1].itemId, "positionMs": 200_000, "durationMs": 1_400_000, "hlc": "001795399999999-0000-ios"]
        cache.update(m, meta)
        guard cache.builds == 1, cache.continueItems.first?.entry.id == files[1].itemId else { return "new progress not first in the continue row, or rows sorted again" }
        return nil
    }

    // MARK: scan
    func scanTwice() async -> String? {
        UserDefaults.standard.removeObject(forKey: "hh.ids"); UserDefaults.standard.removeObject(forKey: "hh.library")
        let share = FakeShare(clip: clip)
        for i in 0..<30 { let p = "Filme/Film \(i)/Film.\(i).mkv"; share.put(p, Self.bytes(p, 3000)) }
        share.delayMs = 15
        let m = await makeModel(share)
        let a = Task { try? await m.scan { _ in } }
        await sleep(30)
        let b = Task { try? await m.scan { _ in } }
        _ = await a.value; _ = await b.value
        guard m.library.byItem.count == 30 else { return "\(m.library.byItem.count) files instead of 30" }
        guard share.rangeReads == 30 else { return "\(share.rangeReads) fingerprint reads for 30 files (a second walk ran)" }
        return nil
    }
    func scanFailingFolder() async -> String? {
        UserDefaults.standard.removeObject(forKey: "hh.ids"); UserDefaults.standard.removeObject(forKey: "hh.library")
        let share = FakeShare(clip: clip)
        let first = ["Seriale/A/A.S01E01.mkv", "Seriale/A/A.S01E02.mkv", "Seriale/B/B.S01E01.mkv", "Seriale/B/B.S01E02.mkv", "Filme/C (2001).mkv"]
        for p in first { share.put(p, Self.bytes(p, 3000)) }
        let m = await makeModel(share)
        var last = ""
        do { try await m.scan { last = $0 } } catch { return "first scan: \(error)" }
        guard m.library.byItem.count == 5 else { return "first scan found \(m.library.byItem.count)" }
        share.failDirs = ["Seriale/B"]
        share.failReads = ["Filme/E (2003).mkv"]
        for p in ["Filme/D (2002).mkv", "Filme/E (2003).mkv"] { share.put(p, Self.bytes(p, 3000)) }
        do { try await m.scan { last = $0 } } catch { return "scan with a folder that does not answer threw \(error)" }
        let paths = Set(m.library.byItem.values.map { $0.file.path })
        guard paths == Set(first + ["Filme/D (2002).mkv"]) else { return "after the second scan: \(paths.sorted())" }
        guard last.contains("nu au răspuns") else { return "the result does not say some folders did not answer: \(last)" }
        share.failDirs = [""]
        let before = m.library.byItem.count
        if (try? await m.scan { _ in }) != nil { return "a stick whose top folder does not answer gave a scan" }
        guard m.library.byItem.count == before else { return "the library changed after a failed scan" }
        return nil
    }

    // MARK: player
    func playsAndSaves() async -> String? {
        guard clip != nil else { return "no clip in Documents (the workflow copies tools/ci/fixtures/subsize.mkv)" }
        guard let f = await libraryModel(), let e = episode(f.m, 1) else { return "library" }
        let m = f.m
        let p = await newPlayer()
        await p.open(e, model: m, meta: nil, fromStart: false)
        guard await waitFor(12, { p.timeMs >= 1500 }) else { return "the clip did not play (time \(p.timeMs) ms, state \(p.player.state.rawValue))" }
        p.leave()
        guard await waitFor(5, { !p.player.isPlaying }) else { return "still playing after Back" }
        await sleep(800)
        guard let r = await record(m, e), ProgressRules.int64(r["positionMs"]) >= 1000 else { return "no saved spot on the stick" }
        guard p.opens == 1 else { return "\(p.opens) opens" }
        return nil
    }
    /// 0.3.17: a .srt next to the episode whose first two reads fail (weak Wi-Fi) is read again once the video plays.
    func lateSidecar() async -> String? {
        guard clip != nil else { return "no clip in Documents" }
        UserDefaults.standard.removeObject(forKey: "hh.ids"); UserDefaults.standard.removeObject(forKey: "hh.library")
        let share = FakeShare(clip: clip)
        for p in Self.episodes { share.put(p, Self.bytes(p, 3000)) }
        let srt = "Seriale/Serial Test/Season 1/Serial.Test.S01E01.ro.srt"
        share.put(srt, Data("1\n00:00:00,500 --> 00:00:04,000\nPrima replică\n\n".utf8))
        let m = await makeModel(share)
        _ = try? await m.scan { _ in }
        guard let e = episode(m, 1) else { return "library" }
        guard e.file.subtitles.count == 1 else { return "the scan found \(e.file.subtitles.count) subtitle files" }
        share.failFirstReads = [srt: 2]
        let p = await newPlayer()
        defer { p.leave() }
        await p.open(e, model: m, meta: nil, fromStart: false)
        guard p.sidecarFiles.isEmpty else { return "open() waited for the subtitle retries" }   // the first retry is 2 s after play()
        guard await waitFor(12, { p.timeMs >= 500 }) else { return "the clip did not play while the subtitle file was missing" }
        guard await waitFor(20, { !p.sidecarFiles.isEmpty }) else { return "the subtitle file never came (left to fail: \(share.failFirstReads[srt] ?? -1))" }
        guard share.failFirstReads[srt] == 0, p.sidecarFiles.count == 1 else { return "reads: \(share.failFirstReads), files: \(p.sidecarFiles.count)" }
        // Back: no more reads after it, and the spot reaches this share before the next check builds a new one (a save
        // still pending would be copied there by flushLeftovers and look like a spot for an episode that never played)
        p.leave()
        guard await waitFor(5, { !self.pendingKeys().contains(self.pid + "|" + e.id) }) else { return "the spot was not saved after Back" }
        // the file never answers this time: after Back it is not asked for any more
        share.failFirstReads = [srt: 99]
        let p2 = await newPlayer()
        await p2.open(e, model: m, meta: nil, fromStart: false)
        guard await waitFor(12, { p2.timeMs >= 500 }) else { return "the clip did not play the second time" }
        p2.leave()
        guard await waitFor(5, { !self.pendingKeys().contains(self.pid + "|" + e.id) }) else { return "the spot was not saved after the second Back" }
        let leftAtBack = share.failFirstReads[srt] ?? 0
        await sleep(7000)   // past the 2 s and 5 s retries
        guard share.failFirstReads[srt] == leftAtBack, p2.sidecarFiles.isEmpty else { return "the subtitle file was asked for again after Back (\(leftAtBack) → \(share.failFirstReads[srt] ?? -1))" }
        return nil
    }
    func ratingsAndOldLookups() async -> String? {
        // a lookup saved by 0.3.6 (no years, no IMDb id) still reads, is looked up once more, and is kept if that finds nothing
        let old: Record = ["v": 2, "source": "tvmaze", "name": "Bleach", "year": 2004, "genres": ["Anime"], "isAnime": true, "episodes": [String: Any](),
                           "absoluteOrder": [String](), "fetchedAt": 5, "titleKey": "show:bleach", "hlc": "x", "key": "k", "schema": 1]
        guard let om = TitleMeta(record: old) else { return "a lookup saved by 0.3.6 does not read" }
        if om.running != nil || om.imdbId != nil || !MetaService.needsLookup(om, now: 10) { return "a 0.3.6 lookup is not looked up again" }
        let kept = MetaService.merge(om, TitleMeta(source: "none"))
        if kept.source != "tvmaze" || kept.v != TitleMeta.version || MetaService.needsLookup(kept, now: 10) { return "a new lookup that found nothing replaced the old one" }
        // IMDb's file is gzip; Apple's decompressor reads the DEFLATE inside it
        var tsv = "tconst\taverageRating\tnumVotes\n"
        for i in 1...60_000 { tsv += "tt\(String(format: "%07d", i))\t\(1 + i % 90 / 10).\(i % 10)\t\(i * 3)\n" }
        guard let deflate = try? (Data(tsv.utf8) as NSData).compressed(using: .zlib) as Data else { return "could not pack the test file" }
        let gz = Data([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 3]) + deflate + Data(count: 8)
        guard let v = try? MetaProviders.decodeRatings(gz, ids: ["tt0000042", "tt0059999", "tt0099999"]) else { return "the gzip file was not unpacked" }
        if v["tt0000042"] != .some(ImdbRating(rating: 5.2, votes: 126)) || v["tt0059999"] != .some(ImdbRating(rating: 6.9, votes: 179_997)) || v["tt0099999"] != .some(nil) {
            return "wrong values: \(v)"
        }
        // a fresh record on the stick is used as it is: nothing is downloaded
        let share = FakeShare(clip: nil)
        let m = await makeModel(share)
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        _ = try? await m.store?.put(ImdbRatings.collection, ImdbRatings.key, RatingsRecord(fetchedAt: now, values: ["tt0434665": ImdbRating(rating: 8.2, votes: 98765)]).record)
        let meta = MetaService()
        meta.clearForTest(); meta.setRatingsForTest(nil)
        var tm = TitleMeta(source: "tvmaze"); tm.imdbId = "tt0434665"; tm.year = 2004; tm.endYear = 2012
        meta.setForTest("show:bleach", tm)
        await meta.refreshRatings(model: m)
        // the test's MetaService saved its ratings in the app's cache: removed, so the demo screens that follow use real ones
        try? FileManager.default.removeItem(at: FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("ratings-v1.json"))
        guard let r = meta.ratings?.rating("tt0434665") else { return "the shared ratings record was not read" }
        if TitleInfo.ratingText(r.rating) != "8,2" { return "rating shown as \(TitleInfo.ratingText(r.rating))" }
        return nil
    }

    func skipIntroOnce() async -> String? {
        guard clip != nil else { return "no clip" }
        guard let f = await libraryModel(), let e = episode(f.m, 1) else { return "library" }
        let p = await newPlayer()
        await p.open(e, model: f.m, meta: nil, fromStart: true)
        p.useChaptersForTest([Skips.Chapter(start: 0, end: 3000, name: "Recap"), Skips.Chapter(start: 3000, end: 15000, name: "Opening"),
                              Skips.Chapter(start: 15000, end: nil, name: "Episode")])
        guard p.skipTimes?.intro?.end == 15000 else { return "no intro from the chapters: \(String(describing: p.skipTimes))" }
        guard await waitFor(15, { p.offersSkipIntro }) else { return "the button never showed (time \(p.timeMs) ms)" }
        let before = p.seeksForTest.count
        p.skipIntro()
        var shown = 0
        for _ in 0..<12 { await sleep(130); if p.offersSkipIntro { shown += 1 }; p.skipIntro() }   // tapping on and on
        let jumps = Array(p.seeksForTest.dropFirst(before))
        guard shown == 0 else { return "the button came back \(shown) times after the tap" }
        guard jumps == [15000] else { return "jumps after the taps: \(jumps)" }
        guard await waitFor(6, { p.timeMs >= 15_500 }) else { return "did not play on after the intro (time \(p.timeMs) ms)" }
        p.seek(by: -10_000)
        guard await waitFor(6, { p.offersSkipIntro }) else { return "going back into the intro did not bring the button back (time \(p.timeMs) ms)" }
        p.leave()
        return nil
    }
    func skipRecapThenIntro() async -> String? {
        guard clip != nil else { return "no clip" }
        guard let f = await libraryModel(), let e = episode(f.m, 1) else { return "library" }
        let p = await newPlayer()
        await p.open(e, model: f.m, meta: nil, fromStart: true)
        p.useChaptersForTest([Skips.Chapter(start: 0, end: 6000, name: "Previously on"), Skips.Chapter(start: 6000, end: 15000, name: "Opening"),
                              Skips.Chapter(start: 15000, end: nil, name: "Episode")])
        guard p.skipTimes?.recap?.end == 6000, p.skipTimes?.intro?.start == 6000 else { return "times: \(String(describing: p.skipTimes))" }
        guard await waitFor(10, { p.offeredSkip == "recap" }) else { return "no recap button at the start (time \(p.timeMs) ms, offered \(String(describing: p.offeredSkip)))" }
        let before = p.seeksForTest.count
        p.skipIntro(); await sleep(150); p.skipIntro()   // a double tap
        guard Array(p.seeksForTest.dropFirst(before)) == [6000] else { return "jumps after a double tap: \(Array(p.seeksForTest.dropFirst(before)))" }
        guard await waitFor(6, { p.offeredSkip == "intro" }) else { return "the intro button did not follow (time \(p.timeMs) ms)" }
        await sleep(1100)
        p.skipIntro()
        guard Array(p.seeksForTest.dropFirst(before)) == [6000, 15000] else { return "jumps: \(Array(p.seeksForTest.dropFirst(before)))" }
        p.leave()
        return nil
    }
    func leaveWhileStarting() async -> String? {
        guard clip != nil else { return "no clip" }
        for backAfter in [0, 40, 150, 400, 900] {
            guard let f = await libraryModel(), let e = episode(f.m, 1) else { return "library" }
            let share = f.share, m = f.m
            share.delayMs = 120   // every answer from the stick takes 120 ms
            let p = await newPlayer()
            let t = Task { await p.open(e, model: m, meta: nil, fromStart: false) }
            await sleep(backAfter)
            p.leave()
            let atBack = p.timeMs
            await t.value
            await sleep(1500)
            if p.player.isPlaying || p.timeMs > atBack + 300 { return "plays after Back pressed \(backAfter) ms into the start" }
            if backAfter <= 40, await record(m, e) != nil { return "a spot was saved for an episode that never played (Back at \(backAfter) ms)" }
        }
        return nil
    }
    func nextThenLeave() async -> String? {
        guard clip != nil else { return "no clip" }
        for backAfter in [30, 300, 900, 1800] {
            guard let f = await libraryModel(), let e1 = episode(f.m, 1), let e2 = episode(f.m, 2) else { return "library" }
            let share = f.share, m = f.m
            let p = await newPlayer()
            await p.open(e1, model: m, meta: nil, fromStart: false)
            guard await waitFor(12, { p.timeMs >= 800 }) else { return "episode 1 did not play" }
            share.delayMs = 400   // the stick slows down
            let t = Task { await p.playNext(e2, meta: nil, markWatched: true) }
            await sleep(backAfter)
            p.leave()
            _ = await t.value
            await sleep(2000)
            if p.player.isPlaying { return "episode 2 plays after Back pressed \(backAfter) ms after Next" }
            if p.opens > 2 { return "\(p.opens) opens" }
        }
        return nil
    }
    func doubleNext() async -> String? {
        guard clip != nil else { return "no clip" }
        guard let f = await libraryModel(), let e1 = episode(f.m, 1), let e2 = episode(f.m, 2), let e3 = episode(f.m, 3) else { return "library" }
        let share = f.share, m = f.m
        let p = await newPlayer()
        await p.open(e1, model: m, meta: nil, fromStart: false)
        guard await waitFor(12, { p.timeMs >= 800 }) else { return "episode 1 did not play" }
        share.delayMs = 150
        let a = Task { await p.playNext(e2, meta: nil, markWatched: false) }
        await sleep(20)
        let b = Task { await p.playNext(e2, meta: nil, markWatched: false) }   // second tap on the same button
        let c = Task { await p.playNext(e3, meta: nil, markWatched: true) }    // and the countdown ending meanwhile
        let ra = await a.value, rb = await b.value, rc = await c.value
        guard ra, !rb, !rc else { return "answers \(ra) \(rb) \(rc): only the first may open" }
        guard p.opens == 2, p.current?.id == e2.id else { return "\(p.opens) opens, now on \(p.current?.file.path ?? "nothing")" }
        guard await waitFor(12, { p.timeMs >= 500 && p.player.isPlaying }) else { return "episode 2 does not play" }
        share.delayMs = 0
        guard await p.playNext(e3, meta: nil, markWatched: false), p.current?.id == e3.id else { return "a later Next was refused" }
        return nil
    }
    func slowBack() async -> String? {
        guard clip != nil else { return "no clip" }
        guard let f = await libraryModel(), let e = episode(f.m, 1) else { return "library" }
        let share = f.share, m = f.m
        let p = await newPlayer()
        await p.open(e, model: m, meta: nil, fromStart: false)
        guard await waitFor(12, { p.timeMs >= 1500 }) else { return "did not play" }
        UserDefaults.standard.removeObject(forKey: "hh.pending")
        share.delayMs = 3000
        let t0 = Date()
        p.leave()
        let ms = Date().timeIntervalSince(t0) * 1000
        guard ms < 100 else { return "Back took \(Int(ms)) ms" }
        guard await waitFor(1, { !p.player.isPlaying }) else { return "still playing after Back" }
        // the spot is kept on the device right away, even if the app were closed before the slow stick answers
        guard await waitFor(2, { self.pendingKeys().contains(self.pid + "|" + e.id) }) else { return "spot not kept on the device: \(pendingKeys())" }
        share.delayMs = 0
        guard await waitFor(15, { !self.pendingKeys().contains(self.pid + "|" + e.id) }) else { return "the save did not reach the stick" }
        guard let r = await record(m, e), ProgressRules.int64(r["positionMs"]) >= 1000 else { return "no saved spot on the stick" }
        return nil
    }
    func stickGoneAndBack() async -> String? {
        guard clip != nil else { return "no clip" }
        guard let f = await libraryModel(), let e = episode(f.m, 1) else { return "library" }
        let share = f.share, m = f.m
        UserDefaults.standard.removeObject(forKey: "hh.pending")
        let p = await newPlayer()
        await p.open(e, model: m, meta: nil, fromStart: false)
        guard await waitFor(12, { p.timeMs >= 2500 }) else { return "did not play" }
        share.offline = true
        p.leave()
        let key = pid + "|" + e.id
        guard await waitFor(3, { self.pendingKeys().contains(key) }) else { return "the spot was not kept on the device" }
        await sleep(500)
        guard pendingKeys().contains(key) else { return "the spot was dropped while the stick was gone" }
        share.offline = false
        await m.flushLeftovers()
        guard await waitFor(5, { !self.pendingKeys().contains(key) }) else { return "still waiting after the stick returned" }
        guard let r = await record(m, e), ProgressRules.int64(r["positionMs"]) >= 2000 else { return "the spot on the stick is missing or too early" }
        return nil
    }
    func playDoesNotWait() async -> String? {
        guard clip != nil else { return "no clip" }
        guard let f = await libraryModel(), let e = episode(f.m, 1) else { return "library" }
        let share = f.share, m = f.m
        let p = await newPlayer()
        await p.open(e, model: m, meta: nil, fromStart: false)
        guard await waitFor(12, { p.timeMs >= 800 }) else { return "did not play" }
        p.player.pause()
        guard await waitFor(3, { !p.player.isPlaying }) else { return "did not pause" }
        share.delayMs = 20_000   // the stick does not answer at all
        let t0 = Date()
        p.togglePlay()
        guard await waitFor(6, { p.player.isPlaying }) else { return "play waited for the stick" }
        let ms = Date().timeIntervalSince(t0) * 1000
        guard ms < 4000 else { return "play started after \(Int(ms)) ms" }
        share.delayMs = 0
        return nil
    }
}

/// Share in memory: the record store works on it as on the stick; playback goes to the local clip. It can be slow
/// (delayMs for every answer), gone (offline), or have folders and files that do not answer.
final class FakeShare: AppShare, @unchecked Sendable {
    private let lock = NSLock()
    private var files: [String: Data] = [:]
    private var _delayMs = 0, _offline = false, _failDirs = Set<String>(), _failReads = Set<String>(), _rangeReads = 0, _failFirst: [String: Int] = [:]
    let clip: URL?
    init(clip: URL?) { self.clip = clip }
    var delayMs: Int { get { lock.withLock { _delayMs } } set { lock.withLock { _delayMs = newValue } } }
    var offline: Bool { get { lock.withLock { _offline } } set { lock.withLock { _offline = newValue } } }
    var failDirs: Set<String> { get { lock.withLock { _failDirs } } set { lock.withLock { _failDirs = newValue } } }
    var failReads: Set<String> { get { lock.withLock { _failReads } } set { lock.withLock { _failReads = newValue } } }
    var rangeReads: Int { lock.withLock { _rangeReads } }
    /// path → how many of the next read() calls fail as if the stick did not answer
    var failFirstReads: [String: Int] { get { lock.withLock { _failFirst } } set { lock.withLock { _failFirst = newValue } } }
    func put(_ path: String, _ data: Data) { lock.withLock { files[path] = data } }

    private func wait() async throws {
        let d = delayMs
        if d > 0 { try? await Task.sleep(nanoseconds: UInt64(d) * 1_000_000) }
        if offline { throw CoreError.offline("the stick does not answer (self-test)") }
    }
    func list(_ dir: String) async throws -> [String] {
        try await wait()
        let p = dir.isEmpty ? "" : dir + "/"
        return lock.withLock {
            files.keys.compactMap { k -> String? in
                guard k.hasPrefix(p) else { return nil }
                let rest = k.dropFirst(p.count)
                return rest.contains("/") ? nil : String(rest)
            }
        }
    }
    func read(_ path: String) async throws -> Data {
        try await wait()
        let failNow = lock.withLock { () -> Bool in
            guard let n = _failFirst[path], n > 0 else { return false }
            _failFirst[path] = n - 1; return true
        }
        if failNow { throw CoreError.offline("the stick did not answer (self-test)") }
        guard let d = lock.withLock({ files[path] }) else { throw CoreError.notFound("NOT_FOUND \(path)") }
        return d
    }
    func writeNew(_ path: String, _ data: Data) async throws {
        try await wait()
        let ok = lock.withLock { () -> Bool in
            if files[path] != nil { return false }
            files[path] = data; return true
        }
        if !ok { throw CoreError.invalid("EEXIST \(path)") }
    }
    func remove(_ path: String) async throws { try await wait(); lock.withLock { files[path] = nil } }
    func mkdirp(_ dir: String) async throws { try await wait() }
    func reset() {}
    func walk(_ dir: String, maxDepth: Int) async throws -> WalkResult {
        try await wait()
        let (all, fails) = lock.withLock { (files, _failDirs) }
        if fails.contains(dir) { throw CoreError.offline("the folder does not answer (self-test)") }
        var r = WalkResult()
        for (k, d) in all where !k.hasPrefix("HouseholdPlayer/") {
            if let f = fails.first(where: { k.hasPrefix($0 + "/") }) { if !r.failedDirs.contains(f) { r.failedDirs.append(f) }; continue }
            let ext = Naming.ext((k as NSString).lastPathComponent)
            guard Naming.videoExtensions.contains(ext) || Subtitles.extensions.contains(ext) else { continue }
            r.entries.append(WalkEntry(path: k, size: Int64(d.count), mtime: 1_700_000_000_000))
        }
        r.entries.sort { $0.path < $1.path }
        return r
    }
    func readRange(_ path: String, start: Int64, end: Int64) async throws -> Data {
        try await wait()
        let (d, fail) = lock.withLock { () -> (Data?, Bool) in _rangeReads += 1; return (files[path], _failReads.contains(path)) }
        if fail { throw CoreError.offline("the file does not answer (self-test)") }
        guard let d else { throw CoreError.notFound("NOT_FOUND \(path)") }
        let a = Int(max(0, start)), b = Int(min(Int64(d.count - 1), end))
        guard a <= b else { return Data() }
        return d.subdata(in: a..<(b + 1))
    }
    func playback(_ path: String, user: String, password: String, domain: String) throws -> (URL, [String]) {
        guard let c = clip else { throw CoreError.notFound("no clip") }
        return (c, [])
    }
}

/// The router's media server, small: a description, one list of videos, and the files with byte ranges.
final class TestMediaServer: @unchecked Sendable {
    var files: [(name: String, data: Data)] = []
    private var listener: NWListener?
    private let q = DispatchQueue(label: "filmoteca.test.dlna")
    private let lock = NSLock()
    private var _served = [String]()
    var served: [String] { lock.withLock { _served } }
    var port: UInt16 { listener?.port?.rawValue ?? 0 }

    func start() async -> Bool {
        guard let l = try? NWListener(using: .tcp) else { return false }
        listener = l
        l.newConnectionHandler = { [weak self] c in guard let self else { return }; c.start(queue: self.q); self.read(c, Data()) }
        l.start(queue: q)
        for _ in 0..<50 { if port != 0 { return true }; try? await Task.sleep(for: .milliseconds(50)) }
        return false
    }
    func stop() { listener?.cancel() }
    private func read(_ c: NWConnection, _ had: Data) {
        c.receive(minimumIncompleteLength: 1, maximumLength: 65536) { [weak self] d, _, done, err in
            guard let self else { return }
            let all = had + (d ?? Data())
            if let r = all.range(of: Data("\r\n\r\n".utf8)) {
                let head = String(decoding: all[..<r.lowerBound], as: UTF8.self)
                let len = self.header(head, "content-length").flatMap { Int($0) } ?? 0
                if all.count - r.upperBound >= len { self.answer(c, head); return }
            }
            if done || err != nil { c.cancel() } else { self.read(c, all) }
        }
    }
    private func header(_ head: String, _ name: String) -> String? {
        head.components(separatedBy: "\r\n").first { $0.lowercased().hasPrefix(name + ":") }.map { String($0.dropFirst(name.count + 1)).trimmingCharacters(in: .whitespaces) }
    }
    private func answer(_ c: NWConnection, _ head: String) {
        let first = head.components(separatedBy: "\r\n")[0].components(separatedBy: " "), path = first.count > 1 ? first[1] : "/"
        lock.withLock { _served.append(first.prefix(2).joined(separator: " ") + (header(head, "range").map { " " + $0 } ?? "")) }
        var status = "200 OK", extra = "", type = "text/xml", body = Data()
        if path == "/rootDesc.xml" {
            body = Data("<root><device><friendlyName>Test</friendlyName><serviceList><service><serviceType>\(DLNA.cds)</serviceType><controlURL>/ctl</controlURL></service></serviceList></device></root>".utf8)
        } else if path == "/ctl" {
            let items = files.enumerated().map { n, f in "<item id=\"\(n)\"><dc:title>\((f.name as NSString).deletingPathExtension)</dc:title><upnp:class>object.item.videoItem</upnp:class><res size=\"\(f.data.count)\" protocolInfo=\"http-get:*:video/x-matroska:*\">http://127.0.0.1:\(port)/MediaItems/\(n)</res></item>" }.joined()
            let didl = "<DIDL-Lite xmlns:dc=\"d\" xmlns:upnp=\"u\">\(items)</DIDL-Lite>".replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;").replacingOccurrences(of: ">", with: "&gt;")
            body = Data("<s:Envelope><s:Body><u:BrowseResponse><Result>\(didl)</Result><NumberReturned>\(files.count)</NumberReturned><TotalMatches>\(files.count)</TotalMatches></u:BrowseResponse></s:Body></s:Envelope>".utf8)
        } else if path.hasPrefix("/MediaItems/"), let n = Int(path.dropFirst(12)), files.indices.contains(n) {
            type = "video/x-matroska"; body = files[n].data
            if let r = header(head, "range"), let m = r.wholeMatch(of: #/bytes=(\d+)-(\d*)/#), let a = Int(m.1), a < body.count {
                let b = min(body.count - 1, Int(m.2) ?? body.count - 1), all = body.count
                body = body.subdata(in: a..<(b + 1)); status = "206 Partial Content"; extra = "Content-Range: bytes \(a)-\(b)/\(all)\r\n"
            }
        } else { status = "404 Not Found" }
        let h = "HTTP/1.1 \(status)\r\nContent-Type: \(type)\r\nContent-Length: \(body.count)\r\nAccept-Ranges: bytes\r\n\(extra)Connection: close\r\n\r\n"
        c.send(content: Data(h.utf8) + body, completion: .contentProcessed { _ in c.cancel() })
    }
}

/// What the simulator shows during the self-test: the player under test and the results so far.
struct SelfTestView: View {
    @StateObject private var t = SelfTest()
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Autotest Filmoteca").font(.headline)
            if let pc = t.pc { VLCVideoView(pc: pc).id(ObjectIdentifier(pc)).frame(height: 180) } else { Color.black.frame(height: 180) }
            ScrollView {
                VStack(alignment: .leading, spacing: 2) {
                    ForEach(Array(t.lines.enumerated()), id: \.offset) { Text($0.element).font(.caption2.monospaced()) }
                }
            }
        }
        .padding()
        .task { await t.runAll() }
    }
}
#endif
