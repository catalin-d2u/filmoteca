import SwiftUI
import HouseholdCore

/// App-wide state: settings, the share connection, profiles, library and per-profile progress.
@MainActor
final class AppModel: ObservableObject {
    struct ShareSettings: Codable, Equatable { var host = "", share = "", root = "", username = "", domain = "WORKGROUP" }
    @Published var share: ShareSettings { didSet { save() } }
    @Published var dlnaLocation: String { didSet { save() } }
    @Published var deviceLabel: String { didSet { save() } }
    @Published var profiles: [Record] = []
    @Published var profile: Record?
    @Published var library = Library() { didSet { libraryVersion &+= 1 } }
    @Published var progress: [String: Record] = [:] { didSet { progressVersion &+= 1 } }
    /// Change counters, so the home screen sorts its rows again only when the library or the progress changed.
    private(set) var libraryVersion = 0, progressVersion = 0
    /// The profile whose records are in `progress` (a refresh rereads only what changed for the same profile).
    private var progressOf = ""
    /// The records as the stick last had them; `progress` is these with the saves still waiting on this phone laid over
    /// (an episode watched on the road shows where it was left, before the stick knows).
    private var stickProgress: [String: Record] = [:]
    /// Saves of a viewing without the stick go only to this phone (see OfflineShare).
    private(set) lazy var offlineStore = RecordStore(adapter: OfflineShare(), hlc: HLC(device: deviceId))
    /// The stick can't be used now: on mobile data, or it did not answer yet.
    var offline: Bool { away || store == nil }
    @Published var status: String = ""
    @Published var pendingCount = 0
    /// "ro" or "en": the language of this device's app (Settings). The whole screen is drawn again when it changes.
    @Published var language = AppLanguage.code { didSet { AppLanguage.set(language) } }
    /// True once the stick answered; the profile screen waits for it instead of showing an empty list.
    @Published private(set) var isConnected = false
    @Published private(set) var connecting = false
    /// Away from the home network (mobile data, no Wi-Fi): the stick can't be reached, so it is not waited for.
    @Published private(set) var away = false
    private var connectTask: Task<Bool, Never>?
    let deviceId: String
    private(set) var store: RecordStore?
    private(set) var adapter: AppShare?
    /// True while a scan runs: a second tap on "Rescanează" does not start another walk over the same stick.
    @Published private(set) var scanning = false
    let defaults = UserDefaults.standard

    init() {
        let d = UserDefaults.standard
        signingExpiry = AppModel.isDemo ? AppModel.demoExpiry : AppModel.readExpiry()   // first: every stored property is set before `self` is used
        share = (try? JSONDecoder().decode(ShareSettings.self, from: d.data(forKey: "hh.share") ?? Data())) ?? ShareSettings()
        dlnaLocation = d.string(forKey: "hh.dlna") ?? ""
        deviceLabel = d.string(forKey: "hh.label") ?? UIDevice.current.name
        if let id = d.string(forKey: "hh.deviceId") { deviceId = id } else {
            let id = (UIDevice.current.userInterfaceIdiom == .pad ? "ipad" : "ios") + ProgressRules.randId(8); d.set(id, forKey: "hh.deviceId"); deviceId = id
        }
        if let data = d.data(forKey: "hh.library"), let files = try? JSONDecoder().decode([MediaFile].self, from: data) { library = Library(files: files) }
        if AppModel.isDemo { loadDemo() }
        #if DEBUG
        if SelfTestFlag.on { return }   // the self-test's share is in memory
        #endif
        if !AppModel.isDemo { Reach.shared.start() }
    }

    /// Launch argument used only by the CI screenshot test: a fake library so the screens can be checked without a router.
    static let isDemo = CommandLine.arguments.contains("-demoLibrary")
    static var demoScreen: String? { CommandLine.arguments.firstIndex(of: "-demoScreen").flatMap { $0 + 1 < CommandLine.arguments.count ? CommandLine.arguments[$0 + 1] : nil } }
    private func loadDemo() {
        share = ShareSettings(host: "demo", share: "demo")
        let paths = ["Seriale/Bleach/Season 17/Bleach.S17E40.mkv", "Seriale/Bleach/Season 17/Bleach.S17E41.mkv", "Seriale/Bleach/Season 1/Bleach.S01E01.mkv",
                     "Seriale/Desperate Housewives/Season 1/Desperate.Housewives.S01E01.mkv", "Seriale/Monster (2004)/Monster.S01E01.mkv",
                     "Anime/[Shinobi] Fairy Tail [720p]/[Shinobi] Fairy Tail - 01 [720p].mkv", "Filme/Inception (2010)/Inception.2010.1080p.mkv",
                     "Filme/The Matrix (1999).mkv", "Seriale/Breaking Bad/Season 1/Breaking.Bad.S01E01.mkv"]
        let files = paths.enumerated().map { i, p in MediaFile(itemId: "f1_demo\(i)", path: p, size: 1_000_000 + Int64(i), mtime: 1_700_000_000_000 + Int64(i) * 1000, smbPath: p) }
        library = Library(files: files)
        profile = ["profileId": "demo0001", "name": "Cătălin", "avatar": "cozy-cat", "color": "#3e63dd"]   // a picture: the corner shows its head
        progress = ["f1_demo0": ["itemId": "f1_demo0", "positionMs": 535_000, "durationMs": 1_400_000, "hlc": "001795300000000-0000-demo", "watched": false],
                    "f1_demo1": ["itemId": "f1_demo1", "positionMs": 1_400_000, "durationMs": 1_400_000, "hlc": "001795200000000-0000-demo", "watched": true]]   // a green mark on the detail page
        if (AppModel.demoScreen ?? "").hasSuffix("away") { away = true; status = awayText }   // "profilesaway", "homeaway": on mobile data
        if ["profiles", "addprofile", "manage", "editprofile", "profilesaway"].contains(AppModel.demoScreen ?? "") {   // the profile screens, with a few profiles
            profile = nil; isConnected = AppModel.demoScreen != "profilesaway"
            profiles = [["profileId": "d1", "name": "Cătălin", "avatar": "cozy-cat", "color": "#3e63dd"], ["profileId": "d2", "name": "Ana", "avatar": "cozy-fox", "color": "#d6409f"],
                        ["profileId": "d3", "name": "Copii", "avatar": "bear", "color": "#ffc53d"], ["profileId": "d4", "name": "Bunica", "avatar": "owl", "color": "#46a758"]]   // Bunica: an old animal id, drawn as its face
        }
    }
    var isConfigured: Bool { !share.host.isEmpty && !share.share.isEmpty }
    var password: String { get { Keychain.get("smb-password") ?? "" } set { Keychain.set("smb-password", newValue) } }

    func save() {
        defaults.set(try? JSONEncoder().encode(share), forKey: "hh.share")
        defaults.set(dlnaLocation, forKey: "hh.dlna"); defaults.set(deviceLabel, forKey: "hh.label")
    }
    func connect() async throws {
        let a = try SMBShareAdapter(host: share.host, share: share.share, root: share.root, user: share.username, password: password, domain: share.domain)
        _ = try await a.list("")
        await attach(a)
    }
    private func attach(_ a: AppShare) async {
        adapter = a
        await ArtCache.shared.setShare(a)
        store = RecordStore(adapter: a, hlc: HLC(device: deviceId))
        isConnected = true
        JSCore.shared.attach(store: store)   // Pentru tine, Lista mea, Descoperă: the same records as the TV
        if dlnaLocation.isEmpty, let cfg = try? await store?.get("config", "dlna"), let loc = cfg["location"] as? String { dlnaLocation = loc }
        await flushLeftovers()
        if profile != nil { Task { await refreshProgress() } }   // picked before the stick answered
        DownloadCenter.shared.pump(self, fresh: true)   // downloads that waited for the stick
    }
    #if DEBUG
    /// Self-test only: works on a share in memory instead of the stick.
    func use(share a: AppShare) async { await attach(a) }
    #endif
    /// Called when the app becomes active again: drop the stale SMB session and pick up progress saved elsewhere.
    func resumeFromBackground() async {
        adapter?.reset()
        await refreshProgress()
        DownloadCenter.shared.pump(self, fresh: true)
    }
    /// Connects if needed, retrying a few times: on first launch iOS asks for Local Network access,
    /// and the attempt made while that question is on screen fails.
    func ensureConnected() async -> Bool {
        await Reach.shared.ready()   // a cold start on mobile data: know it before the router is tried
        if Reach.shared.known && away != Reach.shared.away { reachChanged(Reach.shared.away) }   // its first answer may come before anyone listened
        if Reach.shared.away { if store == nil { status = awayText }; return false }   // the stick is only on the home Wi-Fi
        if store != nil { return true }
        guard isConfigured, !AppModel.isDemo else { return false }
        if let t = connectTask { return await t.value }
        let t = Task<Bool, Never> { @MainActor in
            connecting = true
            defer { connecting = false; connectTask = nil }
            for attempt in 0..<4 {
                if Reach.shared.away { status = awayText; return false }   // went onto mobile data meanwhile
                do {
                    guard try await connectUnlessAway() else { status = awayText; return false }
                    status = ""; return true
                } catch {
                    status = L("Nu mă pot conecta la stick: \(Redact.redact(error.localizedDescription))", "Cannot connect to the stick: \(Redact.redact(error.localizedDescription))")
                    if attempt < 3 {   // the pause before the next try ends at once when the phone leaves the Wi-Fi
                        let until = Date().addingTimeInterval(TimeInterval(2 + attempt * 2))
                        while Date() < until && !Reach.shared.away { try? await Task.sleep(for: .milliseconds(200)) }
                    }
                }
            }
            return false
        }
        connectTask = t
        return await t.value
    }
    /// One attempt to reach the stick that stops waiting as soon as the phone leaves the home Wi-Fi (an attempt to reach
    /// the router from mobile data can hang far longer than its timeout). False: went away first; the attempt itself
    /// finishes on its own and, if it ever answers, is used.
    private func connectUnlessAway() async throws -> Bool {
        final class Box { var result: Result<Void, Error>? }
        let box = Box()
        Task { @MainActor in do { try await self.connect(); box.result = .success(()) } catch { box.result = .failure(error) } }
        while box.result == nil {
            if Reach.shared.away { return false }
            try? await Task.sleep(for: .milliseconds(200))
        }
        try box.result!.get()
        return true
    }
    /// The network changed (from Reach, on the main actor). Back on Wi-Fi the caller tries the stick again.
    func reachChanged(_ isAway: Bool) {
        away = isAway
        if isAway { status = store == nil ? awayText : "" }
        else if status == awayText { status = "" }
    }
    /// Said on the profile screen on mobile data.
    var awayText: String { L("Ești departe de casă: filmele de pe stick merg doar acasă, pe Wi-Fi. Descoperă, Pentru tine și Lista mea merg și acum.",
                             "You are away from home: the stick's videos play only at home, on Wi-Fi. Discover, For you and My list work now too.")
        + (DownloadCenter.shared.ready.isEmpty ? "" : L(" Episoadele descărcate merg oriunde.", " Downloaded episodes play anywhere.")) }
    /// Said on the profile screen when away and no profile was ever kept on this device.
    var noCachedProfilesText: String { L("Profilurile vin de pe stick. Deschide aplicația o dată acasă, pe Wi-Fi, și de atunci le vei avea și pe drum.",
                                         "The profiles come from the stick. Open the app once at home, on Wi-Fi, and from then on you will have them on the go too.") }
    /// The profiles kept on this device, shown at once (before the stick answers, or away from home).
    func cachedProfiles() {
        if profiles.isEmpty, let d = defaults.data(forKey: "hh.profiles"), let p = try? JSONSerialization.jsonObject(with: d) as? [Record] { profiles = p }
    }
    func loadProfiles() async {
        cachedProfiles()
        guard await ensureConnected(), let s = store else {
            if profiles.isEmpty, let d = defaults.data(forKey: "hh.profiles"), let p = try? JSONSerialization.jsonObject(with: d) as? [Record] { profiles = p }
            return
        }
        do {
            let all = try await s.getAll("profiles")
            profiles = all.values.filter { ($0["deleted"] as? Bool) != true }.sorted { ($0["createdAt"] as? String ?? "") < ($1["createdAt"] as? String ?? "") }
            defaults.set(JSON.data(profiles), forKey: "hh.profiles")
        } catch {
            status = L("Folderul partajat nu răspunde: \(error.localizedDescription)", "The shared folder is not answering: \(error.localizedDescription)")
            if let d = defaults.data(forKey: "hh.profiles"), let p = try? JSONSerialization.jsonObject(with: d) as? [Record] { profiles = p }
        }
    }
    func createProfile(name: String, avatar: String, color: String) async throws {
        guard await ensureConnected(), let s = store else { throw CoreError.invalid(L("Nu sunt conectat la stick", "Not connected to the stick")) }
        let id = ProgressRules.randId(12)
        _ = try await s.put("profiles", id, ["profileId": id, "name": name, "avatar": avatar, "color": color, "createdAt": ISO8601DateFormatter().string(from: Date())])
        await loadProfiles()
    }
    /// Name, face or colour changed (or `deleted: true`): merged over the record on the stick as it is now, so a change
    /// made meanwhile on another device (its subtitle choice, say) is kept. Same rules as ProfileStore.update on the TV.
    func updateProfile(_ id: String, _ changes: Record) async throws {
        guard await ensureConnected(), let s = store else { throw CoreError.invalid(L("Nu sunt conectat la stick", "Not connected to the stick")) }
        let cur = try await s.get("profiles", id) ?? profiles.first(where: { $0["profileId"] as? String == id }) ?? [:]
        var b = cur.filter { ["profileId", "name", "avatar", "color", "createdAt", "prefs", "deleted"].contains($0.key) }
        for (k, v) in changes { b[k] = v }
        b["profileId"] = id
        if let n = changes["name"] as? String {
            let t = String(n.trimmingCharacters(in: .whitespacesAndNewlines).prefix(40))
            guard !t.isEmpty else { throw CoreError.invalid(L("Numele lipsește", "The name is missing")) }
            b["name"] = t
        }
        if let a = changes["avatar"] as? String { b["avatar"] = Avatars.resolve(a) }
        guard case .written(let saved) = try await s.put("profiles", id, b) else { throw CoreError.invalid(L("Nu s-a putut salva", "Could not save")) }
        if profile?["profileId"] as? String == id { profile = (saved["deleted"] as? Bool) == true ? nil : saved }
        await loadProfiles()
    }
    /// Gone from every device; the record stays on the stick with `deleted: true`, and so does what the profile watched.
    func deleteProfile(_ id: String) async throws {
        try await updateProfile(id, ["deleted": true])
    }
    func select(_ p: Record) async { profile = p; await refreshProgress() }
    /// "Marchează ca văzut / nevăzut" and "Scoate din Continuă" ("hide"): one save of the episode's record, at the spot it has.
    func mark(_ e: Entry, _ event: String) async throws {
        guard !away, let s = store, let pid = profile?["profileId"] as? String else { throw CoreError.offline(away ? L("Merge doar acasă, pe Wi-Fi", "Works only at home, on Wi-Fi") : L("Neconectat", "Not connected")) }
        let r = progress[e.id]
        let sess = try ProgressSession(store: s, profileId: pid, itemId: e.id, durationMs: ProgressRules.int64(r?["durationMs"]))
        _ = try await sess.start()
        try await sess.save(event, ProgressRules.int64(r?["positionMs"]))
        await refreshProgress()
    }

    // MARK: looking for new episodes by itself
    /// When the last scan on this device is older than 6 hours, the home screen scans again quietly; after a scan that
    /// failed (router off), not again for 30 minutes.
    static let autoScanAfter: TimeInterval = 6 * 3600, autoRetryAfter: TimeInterval = 30 * 60
    var scannedAt: Date? { defaults.object(forKey: "hh.scannedAt") as? Date }
    private var autoFailedAt = Date.distantPast
    func autoScanDue(now: Date = Date()) -> Bool {
        guard !AppModel.isDemo, !scanning, !away, store != nil, now.timeIntervalSince(autoFailedAt) > Self.autoRetryAfter else { return false }
        return now.timeIntervalSince(scannedAt ?? .distantPast) > (defaults.bool(forKey: "hh.scanSoon") ? Self.autoRetryAfter : Self.autoScanAfter)
    }
    /// The quiet scan: how many new files it found, nil when it did not run or failed.
    func autoScan() async -> Int? {
        guard autoScanDue() else { return nil }
        let before = Set(library.byItem.keys)
        do { try await scan { _ in } } catch { autoFailedAt = Date(); return nil }
        return Set(library.byItem.keys).subtracting(before).count
    }

    // MARK: signature expiry (free Apple ID: 7 days)
    /// When this installation stops starting; nil in the simulator, from the App Store or TestFlight.
    let signingExpiry: Date?
    static func readExpiry() -> Date? {
        guard let url = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision"), let d = try? Data(contentsOf: url) else { return nil }
        return Signing.expiry(provision: d)
    }
    /// "Aplicația expiră mâine la 14:20. …" during the last day, nil before.
    var expiryNotice: String? { Signing.notice(expiry: signingExpiry, now: Date(), english: AppLanguage.isEnglish) }
    /// Demo screenshots: the notice of the last day.
    static var demoExpiry: Date? { ["home", "profiles"].contains(demoScreen ?? "") ? Date().addingTimeInterval(20 * 3600) : nil }
    func refreshProgress() async {
        guard !AppModel.isDemo, let pid = profile?["profileId"] as? String, let col = try? ProgressRules.collection(pid) else { return }
        if progressOf != pid {   // another profile: what this phone kept of it, until the stick answers (or on the road)
            progressOf = pid
            stickProgress = Self.keptProgress(pid)
        }
        layOver(pid)   // before the stick is asked: a spot from the road shows at once, however long it takes to answer
        guard !Reach.shared.away, let s = store else { return }
        if !waitingSaves(offlineOnly: true).isEmpty { await flushLeftovers(offlineOnly: true) }   // watched on the road: to the stick first
        // records that did not change since the last refresh are not read again (thousands of files on a big library)
        let all = try? await s.getAll(col, known: stickProgress)
        guard progressOf == pid else { return }   // the profile was changed meanwhile
        if let all { stickProgress = all }
        layOver(pid)
        guard let all, let d = JSON.data(all) else { return }
        let to = Self.keptURL(pid)
        Task.detached(priority: .utility) { try? d.write(to: to, options: .atomic) }
        // what the profile watched, kept for "Pentru tine" (it waits 20 s and never runs while a video plays, as on the TV)
        _ = try? await JSCore.shared.call("remember", [pid, all])
    }
    private func layOver(_ pid: String) {
        progress = OfflineProgress.overlay(stickProgress, waiting: waitingSaves().filter { $0.key.hasPrefix(pid + "|") }.map { $0.value }, device: deviceId)
    }
    /// The record to resume from without the stick: the spot waiting on this phone, else what was last read.
    func offlineRecord(_ itemId: String) -> Record? {
        if let pid = profile?["profileId"] as? String, progressOf == pid { layOver(pid) }
        return progress[itemId]
    }
    /// What each profile watched, kept on this device for the road (not in the cache folder, which iOS may empty).
    private static func keptURL(_ pid: String) -> URL {
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent("progress-\(pid).json")
    }
    private static func keptProgress(_ pid: String) -> [String: Record] {
        guard let d = try? Data(contentsOf: keptURL(pid)) else { return [:] }
        return (try? JSONSerialization.jsonObject(with: d)) as? [String: Record] ?? [:]
    }
    /// The stick's version a viewing without the stick starts from.
    func observedVersion(_ itemId: String) -> String {
        guard let pid = profile?["profileId"] as? String else { return "" }
        return OfflineProgress.observed(known: progressOf == pid ? stickProgress[itemId] : nil, waiting: waitingSaves()[pid + "|" + itemId])
    }
    func loadCorrections() async -> [String: Correction] {
        guard let s = store, let all = try? await s.getAll("corrections") else { return [:] }
        var out = [String: Correction]()
        for (k, r) in all { if let d = JSON.data(r), let c = try? JSONDecoder().decode(Correction.self, from: d) { out[k] = c } }
        return out
    }
    func saveCorrection(_ itemId: String, _ c: Correction) async throws {
        guard let s = store else { return }
        var body = (try? JSONSerialization.jsonObject(with: JSONEncoder().encode(c))) as? Record ?? [:]
        body["itemId"] = itemId
        _ = try await s.put("corrections", itemId, body)
        library = Library(files: library.byItem.values.map { $0.file }, corrections: await loadCorrections())
    }

    // MARK: scan (SMB walk + fingerprint; reuses the shared index so known files need no reads)
    /// Returns how many folders and files did not answer (0: everything on the stick was read).
    @discardableResult
    func scan(progress report: @escaping (String) -> Void) async throws -> Int {
        guard !scanning else { return 0 }
        guard !away else { throw CoreError.offline(L("Biblioteca se scanează doar acasă, pe Wi-Fi", "The library is scanned only at home, on Wi-Fi")) }
        guard let a = adapter, let s = store else { throw CoreError.offline(L("Neconectat", "Not connected")) }
        scanning = true
        defer { scanning = false }
        report(L("Se citește structura folderelor…", "Reading the folders…"))
        let result = try await a.walk("", maxDepth: 8)
        let walked = result.entries
        let videos = walked.filter { Naming.isVideo($0.path) }
        // files under a folder that did not answer, or that could not be read now, stay as they were (they are not deleted)
        let old = library.byItem.values.map { $0.file }
        let kept = old.filter { f in result.failedDirs.contains { f.path.hasPrefix($0 + "/") } }
        let oldByPath = Dictionary(old.map { ($0.path, $0) }, uniquingKeysWith: { a, _ in a })
        var unreadable = [String](), silent = 0
        var known = [String: String]()   // path|size -> itemId from shared index + local cache
        if let idx = try? await s.get("index", "library"), let files = idx["files"] as? [Record] {
            for f in files { if let p = f["path"] as? String, let id = f["itemId"] as? String { known["\(p)|\(ProgressRules.int64(f["size"]))"] = id } }
        }
        if let d = defaults.dictionary(forKey: "hh.ids") as? [String: String] { known.merge(d) { a, _ in a } }
        var files = [MediaFile](), done = 0, seen = Set<String>()
        let byDir = Dictionary(grouping: walked.filter { !Naming.isVideo($0.path) }) { ($0.path as NSString).deletingLastPathComponent }
        for v in videos {
            done += 1; if done % 5 == 0 { report(L("Identificare \(done)/\(videos.count)", "Identifying \(done)/\(videos.count)")) }
            let k = "\(v.path)|\(v.size)"
            let id: String
            if let hit = known[k] { id = hit } else {
                let read = { try await MediaIdentity.fingerprint(size: v.size) { st, en in try await a.readRange(v.path, start: st, end: en) } }
                do {
                    do { id = try await read() } catch { try? await Task.sleep(for: .milliseconds(500)); id = try await read() }   // a busy router: once more
                    silent = 0
                } catch {
                    unreadable.append(v.path)
                    if !SMBShareAdapter.isAnswer(error) { silent += 1; if silent >= 4 { throw error } }   // the router is gone
                    if let f = oldByPath[v.path], !seen.contains(f.itemId) { seen.insert(f.itemId); files.append(f) }
                    continue
                }
                known[k] = id
            }
            if seen.contains(id) { continue }; seen.insert(id)
            let dir = (v.path as NSString).deletingLastPathComponent, name = (v.path as NSString).lastPathComponent
            let sibs = (byDir[dir] ?? []).map { ($0.path as NSString).lastPathComponent } + [name]
            let subsDirs = byDir.filter { ($0.key as NSString).deletingLastPathComponent == dir && ["subs", "sub", "subtitles", "subtitrari", "subtitrări"].contains(($0.key as NSString).lastPathComponent.lowercased()) }
                .flatMap { kv in kv.value.map { (dir: kv.key, name: ($0.path as NSString).lastPathComponent) } }
            let subs = Subtitles.findSidecars(video: name, siblings: sibs, subsDir: subsDirs).map { t -> SubtitleTrack in var t = t; t.dir = t.dir ?? dir; return t }
            files.append(MediaFile(itemId: id, path: v.path, size: v.size, mtime: v.mtime, smbPath: v.path, subtitles: subs))
        }
        for f in kept where !seen.contains(f.itemId) { seen.insert(f.itemId); files.append(f) }
        defaults.set(known, forKey: "hh.ids")
        defaults.set(try? JSONEncoder().encode(files), forKey: "hh.library")
        let missedPaths = result.failedDirs + unreadable, missed = missedPaths.count
        // something new did not answer: the quiet scan looks again in 30 minutes instead of 6 hours (a folder that never
        // answers does not bring a scan every half hour)
        let shown = Array(missedPaths.prefix(20))
        defaults.set(missed > 0 && shown != defaults.stringArray(forKey: "hh.scanMissed") ?? [], forKey: "hh.scanSoon")
        defaults.set(Date(), forKey: "hh.scannedAt")
        defaults.set(shown, forKey: "hh.scanMissed")
        library = Library(files: files, corrections: await loadCorrections())
        _ = try? await s.put("index", "library", ["files": files.map { ["itemId": $0.itemId, "path": $0.path, "size": $0.size, "mtime": $0.mtime ?? NSNull()] as Record }, "scannedBy": deviceLabel])
        report(missed == 0 ? L("✓ \(files.count) fișiere", "✓ \(files.count) files") : L("✓ \(files.count) fișiere (\(missed) nu au răspuns, rămân cele de dinainte)", "✓ \(files.count) files (\(missed) did not answer, the earlier ones are kept)"))
        return missed
    }

    // MARK: pending saves after an abrupt exit
    /// `offline`: from a viewing without the stick; those are delivered whenever the stick answers again, not only after a restart.
    /// `session`: the viewing that saves. One that ended late (its last save took long) neither replaces nor clears a newer
    /// spot of a later viewing of the same episode.
    func persistPending(_ key: String, _ list: [(body: Record, createdAt: Int64)], _ observed: String, session: String, offline: Bool = false) {
        var all = defaults.dictionary(forKey: "hh.pending") ?? [:]
        var offline = offline
        if let have = waitingSaves()[key] {
            if have.body["sessionId"] as? String ?? "" != session {
                guard let mine = list.last, mine.createdAt >= have.createdAt else { return }
            } else if have.offline { offline = true }   // handed over when the viewing ended: stays so, even if its last save fails later
        }
        if let last = list.last, let data = JSON.data(["body": last.body, "createdAt": last.createdAt, "observed": observed, "offline": offline] as [String: Any]) { all[key] = data } else { all[key] = nil }
        defaults.set(all, forKey: "hh.pending"); pendingCount = all.count
    }
    /// The saves waiting on this phone, by "profile|item".
    func waitingSaves(offlineOnly: Bool = false) -> [String: WaitingSave] {
        var out = [String: WaitingSave]()
        for (key, v) in defaults.dictionary(forKey: "hh.pending") ?? [:] {
            guard let d = v as? Data, let o = try? JSONSerialization.jsonObject(with: d) as? Record, let body = o["body"] as? Record else { continue }
            if offlineOnly && (o["offline"] as? Bool) != true { continue }
            out[key] = WaitingSave(body: body, createdAt: ProgressRules.int64(o["createdAt"]), observed: o["observed"] as? String ?? "", offline: (o["offline"] as? Bool) == true)
        }
        return out
    }
    func flushLeftovers(offlineOnly: Bool = false) async {
        guard store != nil else { return }
        var failed = 0
        for key in waitingSaves(offlineOnly: offlineOnly).keys {
            do { try await deliver(key) } catch { failed += 1; if failed >= 2 { return } }   // the stick does not answer: later
        }
    }
    /// Brings the save waiting for "profile|item" to the stick. Throws when the stick does not answer; nothing waiting is fine.
    func deliver(_ key: String) async throws {
        guard let s = store, let w = waitingSaves()[key], let pid = w.body["profileId"] as? String, let item = w.body["itemId"] as? String else { return }
        let sess = try ProgressSession(store: s, profileId: pid, itemId: item, sessionId: w.body["sessionId"] as? String)
        sess.restoreQueue([(w.body, w.createdAt)], observed: w.observed, byPlayTime: w.offline)
        let written = try await sess.flush()
        guard sess.pending.isEmpty else { return }
        // what the stick has now, known here before the next refresh (without "key", so that one reads it again)
        if progressOf == pid {
            var r = sess.superseded ?? w.body
            r["key"] = nil; if written { r["hlc"] = sess.observed }
            stickProgress[item] = r
        }
        // delivered, or refused because another device went further: either way done, unless this phone saved a newer spot
        // meanwhile (still watching), which stays
        if let now = waitingSaves()[key], now.createdAt == w.createdAt { persistPending(key, [], "", session: w.body["sessionId"] as? String ?? "") }
    }
}

/// JSONSerialization stops the app (an Objective-C exception that `try?` does not catch) on a value JSON can't hold,
/// such as an infinite number in a damaged record; this checks first.
enum JSON {
    static func data(_ o: Any) -> Data? { JSONSerialization.isValidJSONObject(o) ? try? JSONSerialization.data(withJSONObject: o) : nil }
}

extension AppModel {
    /// "Continuă vizionarea": one card per series, the episode played last, or after a finished one the next one not
    /// watched yet (core/src/progress.js continueWatching with groupOf + nextOf, as on the TV).
    nonisolated static func continueRow(_ progress: [String: Record], _ lib: Library, limit: Int = 30) -> [Record] {
        ProgressSession.continueWatching(progress, limit: limit, groupOf: { lib.byItem[$0]?.titleKey }, nextOf: { lib.nextEpisode(after: $0)?.id })
    }
}
