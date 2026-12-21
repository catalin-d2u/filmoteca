import Foundation
import UIKit
import HouseholdCore

/// Episodes and films kept on this iPhone or iPad for the road ("Descărcate"): the original file and the subtitle files
/// next to it on the stick.
///
/// The video comes over HTTP from the router's media server (DLNA), because iOS goes on with a download while the screen
/// is off only over HTTP. When the media server does not have the file, or does not answer, it is copied from the shared
/// folder (SMB) while the app is open. Whichever way it came, its content is checked (MediaIdentity) before it counts as
/// downloaded.
struct DownloadItem: Codable, Identifiable, Equatable {
    enum State: String, Codable { case waiting, running, ready, failed }
    var id: String { file.itemId }
    var file: MediaFile
    var titleKey: String, titleName: String, label: String
    var episodeName: String?, minutes: Int?, still: String?, poster: String?
    var state = State.waiting
    var addedAt = Date()
    /// "Șterge-le singure după ce le văd".
    var autoDelete = false
    /// Watched to the end on this device; with autoDelete it goes when the player closes.
    var seen = false
    /// The media server can't give this file: it is copied from the shared folder instead.
    var overSmb = false
    var tries = 0
    /// Paths on the stick of the subtitle files already here.
    var subs: [String] = []
    var artDone = false
}

/// Where downloads live. Application Support, not the cache folder (iOS may empty that one), and not in iCloud backups.
enum DownloadFiles {
    static let root: URL = {
        var u = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("Downloads", isDirectory: true)
        try? FileManager.default.createDirectory(at: u, withIntermediateDirectories: true)
        var v = URLResourceValues(); v.isExcludedFromBackup = true
        try? u.setResourceValues(v)
        return u
    }()
    static let index = root.appendingPathComponent("index.json")
    static func dir(_ id: String) -> URL { root.appendingPathComponent(id.filter { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "_") }, isDirectory: true) }
    static func video(_ f: MediaFile) -> URL { dir(f.itemId).appendingPathComponent("video." + (Naming.ext((f.path as NSString).lastPathComponent).nonEmptyExt ?? "mkv")) }
    static func part(_ id: String) -> URL { dir(id).appendingPathComponent("part") }
    static func resume(_ id: String) -> URL { dir(id).appendingPathComponent("resume") }
    static func subPath(_ t: SubtitleTrack) -> String { (t.dir.map { $0.isEmpty ? "" : $0 + "/" } ?? "") + t.name }
    static func sub(_ id: String, _ path: String) -> URL { dir(id).appendingPathComponent("sub-" + String(SHA256Hasher.hex(path).prefix(16))) }
    static func makeDir(_ id: String) { try? FileManager.default.createDirectory(at: dir(id), withIntermediateDirectories: true) }

    /// Throws unless the file is whole and is the very file of the library (size, first and last 64 KB).
    static func check(_ url: URL, _ f: MediaFile) throws {
        let size = (try FileManager.default.attributesOfItem(atPath: url.path)[.size] as? NSNumber)?.int64Value ?? -1
        guard size == f.size else { throw CoreError.invalid("size \(size) instead of \(f.size)") }
        let h = try FileHandle(forReadingFrom: url)
        defer { try? h.close() }
        var chunks = [Data]()
        for r in MediaIdentity.ranges(size: size) {
            try h.seek(toOffset: UInt64(r.start))
            chunks.append(try h.read(upToCount: Int(r.end - r.start + 1)) ?? Data())
        }
        guard try MediaIdentity.fingerprint(size: size, chunks: chunks) == f.itemId else { throw CoreError.invalid("another file") }
    }
    /// Puts a finished file in its place after checking it.
    static func accept(_ url: URL, _ f: MediaFile) throws {
        try check(url, f)
        makeDir(f.itemId)
        let to = video(f)
        try? FileManager.default.removeItem(at: to)
        try FileManager.default.moveItem(at: url, to: to)
        try? FileManager.default.removeItem(at: resume(f.itemId))
    }
    static func freeBytes() -> Int64 {
        let v = try? URL(fileURLWithPath: NSHomeDirectory()).resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey, .volumeAvailableCapacityKey])
        let a = v?.volumeAvailableCapacityForImportantUsage ?? 0
        return a > 0 ? a : Int64(v?.volumeAvailableCapacity ?? 0)
    }
}
private extension String { var nonEmptyExt: String? { isEmpty ? nil : self } }

/// Bytes here so far of the downloads on their way.
@MainActor
final class DownloadProgress: ObservableObject { @Published fileprivate(set) var bytes: [String: Int64] = [:] }

/// A little more time from iOS after the app leaves the screen.
@MainActor
private final class Grace {
    private var id = UIBackgroundTaskIdentifier.invalid
    init() { id = UIApplication.shared.beginBackgroundTask { [weak self] in MainActor.assumeIsolated { self?.end() } } }
    func end() { if id != .invalid { UIApplication.shared.endBackgroundTask(id); id = .invalid } }
}

@MainActor
final class DownloadCenter: NSObject, ObservableObject {
    static let shared = DownloadCenter()
    @Published private(set) var items: [DownloadItem] = []
    /// Apart, so the rings move without every screen that shows downloads being drawn again.
    let progress = DownloadProgress()
    private var bytes: [String: Int64] { get { progress.bytes } set { progress.bytes = newValue } }
    /// A copy from the shared folder runs: it goes on only while the app is open.
    @Published private(set) var copying: String?
    private weak var model: AppModel?
    private var tasks = Set<String>()   // ids with an HTTP download handed to iOS
    private var prepared = false, pumping = false, again = false
    private var preparing: Task<Void, Never>?
    private var wake: (() -> Void)?
    private var playing: String?
    private var lastBytesAt = [String: Date]()
    static let sessionId = "filmoteca.downloads"

    private lazy var session: URLSession = {
        let c = URLSessionConfiguration.background(withIdentifier: Self.sessionId)
        c.isDiscretionary = false
        c.sessionSendsLaunchEvents = true
        c.allowsCellularAccess = false            // the router is only on the home Wi-Fi
        c.httpMaximumConnectionsPerHost = 1       // one after the other: the stick reads one file fastest
        c.timeoutIntervalForResource = 24 * 3600
        return URLSession(configuration: c, delegate: self, delegateQueue: nil)
    }()
    /// Questions to the media server (lists, and the two small pieces that tell whether a file is the right one).
    nonisolated private static let ask: URLSession = {
        let c = URLSessionConfiguration.ephemeral
        c.timeoutIntervalForRequest = 8; c.timeoutIntervalForResource = 30; c.allowsCellularAccess = false
        return URLSession(configuration: c)
    }()

    private override init() {
        super.init()
        #if DEBUG
        if AppModel.isDemo { demo(); return }
        #endif
        if let d = try? Data(contentsOf: DownloadFiles.index), let l = try? JSONDecoder().decode([DownloadItem].self, from: d) {
            items = l.map { i in
                var i = i
                let here = FileManager.default.fileExists(atPath: DownloadFiles.video(i.file).path)
                if here { i.state = .ready } else if i.state != .failed { i.state = .waiting }
                return i
            }
        }
        sweep()
        if !active.isEmpty { Task { await prepare() } }   // also on the road: iOS may have finished some meanwhile
    }

    // MARK: what the screens ask
    var ready: [DownloadItem] { items.filter { $0.state == .ready } }
    var active: [DownloadItem] { items.filter { $0.state != .ready } }
    func item(_ id: String) -> DownloadItem? { items.first { $0.id == id } }
    var usedBytes: Int64 { ready.reduce(0) { $0 + $1.file.size } }
    func done(_ i: DownloadItem) -> Int64 { i.state == .ready ? i.file.size : min(i.file.size, bytes[i.id] ?? 0) }
    func fraction(_ i: DownloadItem) -> Double { i.file.size > 0 ? Double(done(i)) / Double(i.file.size) : 0 }
    /// Subtitle files on the stick that are not here yet (read again whenever the stick answers).
    func missingSubs(_ i: DownloadItem) -> [SubtitleTrack] { i.file.subtitles.filter { $0.kind != "bitmap" && !i.subs.contains(DownloadFiles.subPath($0)) } }
    /// The downloaded file of an episode, nil when it is not here.
    func localVideo(_ id: String) -> URL? {
        guard let i = item(id), i.state == .ready else { return nil }
        let u = DownloadFiles.video(i.file)
        return FileManager.default.fileExists(atPath: u.path) ? u : nil
    }
    func localSubtitle(_ id: String, _ t: SubtitleTrack) -> Data? { try? Data(contentsOf: DownloadFiles.sub(id, DownloadFiles.subPath(t))) }
    /// The library's entry, or one made from the file kept here (the stick may not have it any more).
    func entry(_ i: DownloadItem, _ lib: Library) -> Entry? { lib.byItem[i.id] ?? Library(files: [i.file]).byItem[i.id] }

    // MARK: adding and removing
    func add(_ entries: [Entry], autoDelete: Bool, model m: AppModel, meta: MetaService) {
        for e in entries where item(e.id) == nil {
            let tm = meta.meta(key: e.titleKey), ep = meta.episode(e)
            items.append(DownloadItem(file: e.file, titleKey: e.titleKey, titleName: tm?.name ?? e.parsed.title,
                                      label: e.kind == "movie" ? "" : Library.episodeLabel(e), episodeName: ep?.name ?? e.parsed.episodeTitle,
                                      minutes: ep?.runtime, still: ep?.still ?? tm?.backdrop ?? tm?.poster, poster: tm?.poster, autoDelete: autoDelete))
        }
        save()
        pump(m)
    }
    func remove(_ ids: [String]) {
        for id in ids {
            guard items.contains(where: { $0.id == id }) else { continue }
            items.removeAll { $0.id == id }
            bytes[id] = nil; lastBytesAt[id] = nil
            if tasks.remove(id) != nil { session.getAllTasks { l in l.filter { $0.taskDescription == id }.forEach { $0.cancel() } } }
            try? FileManager.default.removeItem(at: DownloadFiles.dir(id))
        }
        if items.isEmpty { Task { await ArtCache.shared.unpinAll() } }
        save()
    }
    func retry(_ id: String) {
        change(id) { $0.state = .waiting; $0.tries = 0; $0.overSmb = false }
        if let m = model { pump(m) }
    }
    private func change(_ id: String, _ f: (inout DownloadItem) -> Void) {
        guard let k = items.firstIndex(where: { $0.id == id }) else { return }
        var i = items[k]; f(&i)
        if i != items[k] { items[k] = i; save() }
    }
    private func save() {
        guard !AppModel.isDemo, let d = try? JSONEncoder().encode(items) else { return }
        try? d.write(to: DownloadFiles.index, options: .atomic)
    }

    // MARK: watching
    func started(_ id: String) { playing = id }
    /// Watched to the end on this device.
    func watched(_ id: String) { change(id) { $0.seen = true } }
    /// The player closed: what was watched and marked for it goes, after libVLC let go of the file.
    func playerClosed() {
        playing = nil
        Task { try? await Task.sleep(for: .seconds(4)); sweep() }
    }
    private func sweep() { if playing == nil { remove(items.filter { $0.seen && $0.autoDelete && $0.state == .ready }.map { $0.id }) } }

    // MARK: downloading
    func wokenByDownloads(_ handler: @escaping () -> Void) { wake = handler; _ = session }

    /// Starts what can start now. Called when something is added, when the stick answers, and after each file.
    func pump(_ m: AppModel) {
        model = m
        guard !AppModel.isDemo, !items.isEmpty else { return }
        if pumping { again = true; return }
        guard !m.away, m.store != nil, let a = m.adapter else { return }
        pumping = true
        Task {
            let grace = Grace()   // the screen goes off right after the tap: iOS still gives ~30 s to hand it the downloads
            repeat {
                again = false
                await prepare()
                await startHttp(m)
                await extras(m, a)
                await copyNext(m, a)
            } while again && !m.away
            pumping = false
            grace.end()
        }
    }

    /// After a start of the app: which downloads iOS still has, and the ones it finished meanwhile (told to the delegate).
    private func prepare() async {
        if preparing == nil { preparing = Task { await self.adopt() } }
        await preparing?.value
    }
    private func adopt() async {
        defer { prepared = true }
        guard !active.isEmpty else { return }
        let all = await session.allTasks
        for t in all { if let id = t.taskDescription, item(id) != nil { tasks.insert(id) } else { t.cancel() } }
        try? await Task.sleep(for: .seconds(1))   // the delegate hears of the finished ones first
        for i in active where !tasks.contains(i.id) && i.state == .running { change(i.id) { $0.state = .waiting } }
    }

    private func startHttp(_ m: AppModel) async {
        let todo = items.filter { $0.state == .waiting && !$0.overSmb && !tasks.contains($0.id) }
        guard !todo.isEmpty else { return }
        // one that was cut short goes on from where it stopped
        var fresh = [DownloadItem]()
        for i in todo {
            if let d = try? Data(contentsOf: DownloadFiles.resume(i.id)) {
                try? FileManager.default.removeItem(at: DownloadFiles.resume(i.id))
                start(session.downloadTask(withResumeData: d), i)
            } else { fresh.append(i) }
        }
        guard !fresh.isEmpty else { return }
        let urls = await Self.addresses(fresh, dlna: m.dlnaLocation, host: m.share.host)
        for i in fresh {
            guard item(i.id) != nil else { continue }   // removed meanwhile
            if let u = urls[i.id] { start(session.downloadTask(with: u), i) } else { change(i.id) { $0.overSmb = true } }
        }
        let n = fresh.filter { urls[$0.id] == nil }.count
        if n > 0 { Diagnostics.shared.log("Downloads: \(n) of \(fresh.count) not on the media server, copied from the shared folder") }
    }
    private func start(_ t: URLSessionDownloadTask, _ i: DownloadItem) {
        t.taskDescription = i.id
        t.countOfBytesClientExpectsToReceive = i.file.size
        tasks.insert(i.id)
        t.resume()
    }

    /// Each file's address on the media server, checked by content. Empty when there is no media server.
    nonisolated static func addresses(_ list: [DownloadItem], dlna: String, host: String) async -> [String: URL] {
        // the address the TV saved, else the usual one of the router's media server
        let places = [dlna, "http://\(host):8200/rootDesc.xml"].filter { !$0.isEmpty }
        for place in places {
            guard let u = URL(string: place), u.scheme != nil, let d = try? await ask.data(from: u).0, let server = try? DLNA.parseDescription(d, location: place),
                  let found = try? await DlnaFinder.find(list.map { .init(id: $0.id, size: $0.file.size, name: ($0.file.path as NSString).lastPathComponent) }, on: server,
                                                         fetch: { try await ask.data(for: $0).0 }) else { continue }
            var out = [String: URL]()
            for i in list {
                for a in found[i.id] ?? [] {
                    guard let u = URL(string: a), let id = try? await MediaIdentity.fingerprint(size: i.file.size, reader: { try await piece(u, $0, $1) }), id == i.id else { continue }
                    out[i.id] = u; break
                }
            }
            if !out.isEmpty { return out }
        }
        return [:]
    }
    nonisolated private static func piece(_ u: URL, _ a: Int64, _ b: Int64) async throws -> Data {
        var r = URLRequest(url: u)
        r.setValue("bytes=\(a)-\(b)", forHTTPHeaderField: "Range")
        let (stream, resp) = try await ask.bytes(for: r)
        let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
        guard code == 206 || (code == 200 && a == 0) else { throw CoreError.invalid("no range") }
        let n = Int(b - a + 1)
        var d = Data(); d.reserveCapacity(n)
        for try await x in stream { d.append(x); if d.count == n { break } }
        return d
    }

    /// The small things: subtitle files next to the video, and the pictures.
    private func extras(_ m: AppModel, _ a: AppShare) async {
        for i in items {
            if m.away { return }
            // a subtitle put on the stick after the download comes too
            if let now = m.library.byItem[i.id]?.file, now.subtitles != i.file.subtitles, !now.subtitles.isEmpty { change(i.id) { $0.file.subtitles = now.subtitles } }
            guard let cur = item(i.id) else { continue }
            for t in missingSubs(cur) {
                let p = DownloadFiles.subPath(t)
                for wait in [0, 1, 3] {
                    if wait > 0 { try? await Task.sleep(for: .seconds(wait)) }
                    do {
                        let d = try await a.read(p)
                        guard item(i.id) != nil else { break }
                        DownloadFiles.makeDir(i.id)
                        try d.write(to: DownloadFiles.sub(i.id, p), options: .atomic)
                        change(i.id) { if !$0.subs.contains(p) { $0.subs.append(p) } }
                        break
                    } catch {
                        if RecordStore.isGone(error) { change(i.id) { $0.file.subtitles.removeAll { DownloadFiles.subPath($0) == p } }; break }   // deleted since the scan
                    }
                }
            }
            if !cur.artDone {
                var ok = true
                for u in Set([cur.still, cur.poster].compactMap { $0 }) { if !(await ArtCache.shared.pin(u)) { ok = false } }
                if ok { change(i.id) { $0.artDone = true } }
            }
        }
    }

    /// Copies from the shared folder, one file after the other, going on from where an earlier copy stopped.
    private func copyNext(_ m: AppModel, _ a: AppShare) async {
        while !again, !m.away, let i = items.first(where: { $0.overSmb && $0.state == .waiting }) {
            copying = i.id
            change(i.id) { $0.state = .running }
            UIApplication.shared.isIdleTimerDisabled = true
            let r = await copy(i, m, a)
            copying = nil
            UIApplication.shared.isIdleTimerDisabled = false
            guard item(i.id) != nil else { continue }   // removed meanwhile
            switch r {
            case .success: change(i.id) { $0.state = .ready }; bytes[i.id] = nil
            case .failure(let e):
                Diagnostics.shared.log("Download copy stopped: \(Redact.redact(e.localizedDescription))")
                change(i.id) { $0.tries += 1; $0.state = m.away || $0.tries < 5 ? .waiting : .failed }
                if m.away { return }
                try? await Task.sleep(for: .seconds(3))
            }
        }
    }
    private func copy(_ i: DownloadItem, _ m: AppModel, _ a: AppShare) async -> Result<Void, Error> {
        let path = i.file.smbPath ?? i.file.path, part = DownloadFiles.part(i.id), size = i.file.size
        DownloadFiles.makeDir(i.id)
        do {
            if !FileManager.default.fileExists(atPath: part.path) { try Data().write(to: part) }
            let h = try FileHandle(forWritingTo: part)
            defer { try? h.close() }
            var at = Int64(try h.seekToEnd())
            if at > size { try h.truncate(atOffset: 0); at = 0 }
            while at < size {
                if item(i.id) == nil { return .failure(CancellationError()) }
                if m.away { throw CoreError.offline("away") }
                let d = try await a.readRange(path, start: at, end: min(size, at + 2_097_152) - 1)
                guard !d.isEmpty else { throw CoreError.offline("short read") }
                if item(i.id) == nil { return .failure(CancellationError()) }
                try h.write(contentsOf: d)
                at += Int64(d.count)
                report(i.id, at)
            }
            try h.close()
            do { try DownloadFiles.accept(part, i.file) } catch { try? FileManager.default.removeItem(at: part); throw error }
            return .success(())
        } catch { return .failure(error) }
    }
    private func report(_ id: String, _ n: Int64) {
        guard Date().timeIntervalSince(lastBytesAt[id] ?? .distantPast) > 0.5 else { return }   // the screens are not redrawn for every packet
        lastBytesAt[id] = Date(); bytes[id] = n
        change(id) { if $0.state == .waiting { $0.state = .running } }
    }

    // MARK: answers of the HTTP downloads
    /// `why` nil: the file is in its place.
    private func httpEnded(_ id: String, _ why: String?, wrongFile: Bool) {
        tasks.remove(id); bytes[id] = nil
        guard let i = item(id), i.state != .ready else { return }
        if let why {
            Diagnostics.shared.log("Download over HTTP stopped: \(why)")
            let away = model?.away ?? true
            change(id) { $0.state = .waiting; if !away { $0.tries += 1 }; if wrongFile || $0.tries >= 3 { $0.overSmb = true; $0.tries = 0 } }
            if !away, let m = model { Task { try? await Task.sleep(for: .seconds(4)); pump(m) } }
        } else {
            change(id) { $0.state = .ready; $0.tries = 0 }
            if let m = model { pump(m) }
        }
    }
    #if DEBUG
    /// The CI screenshots: the demo library's Bleach, partly here, partly on its way ("downloading"), or all here.
    private func demo() {
        guard let s = AppModel.demoScreen, ["downloads", "downloading", "homeaway"].contains(s) else { return }
        func one(_ n: Int, _ path: String, _ size: Int64, _ name: String, _ state: DownloadItem.State) -> DownloadItem {
            let e = Library(files: [MediaFile(itemId: "f1_demo\(n)", path: path, size: size, smbPath: path)]).byItem["f1_demo\(n)"]!
            return DownloadItem(file: e.file, titleKey: e.titleKey, titleName: e.parsed.title, label: Library.episodeLabel(e), episodeName: name, minutes: 24, state: state)
        }
        let coming = s == "downloading"
        items = [one(0, "Seriale/Bleach/Season 17/Bleach.S17E40.mkv", 1_120_000_000, "My Last Words", .ready),
                 one(1, "Seriale/Bleach/Season 17/Bleach.S17E41.mkv", 1_180_000_000, "Hopeless", coming ? .running : .ready),
                 one(2, "Seriale/Bleach/Season 1/Bleach.S01E01.mkv", 640_000_000, "The Day I Became a Shinigami", coming ? .waiting : .ready)]
        bytes = coming ? ["f1_demo1": 530_000_000] : [:]
    }
    /// Self-test only.
    func resetForTest() { remove(items.map { $0.id }); playing = nil; model = nil }
    #endif
}

extension DownloadCenter: URLSessionDownloadDelegate {
    nonisolated func urlSession(_ s: URLSession, downloadTask t: URLSessionDownloadTask, didWriteData n: Int64, totalBytesWritten total: Int64, totalBytesExpectedToWrite all: Int64) {
        guard let id = t.taskDescription else { return }
        Task { @MainActor in if self.tasks.contains(id) || !self.prepared { self.report(id, total) } }
    }
    /// The file is gone when this returns, so it is checked and moved here.
    nonisolated func urlSession(_ s: URLSession, downloadTask t: URLSessionDownloadTask, didFinishDownloadingTo at: URL) {
        guard let id = t.taskDescription else { return }
        var why: String?
        let code = (t.response as? HTTPURLResponse)?.statusCode ?? 0
        // read from disk: iOS may have started the app only for this, before the list on screen exists
        let list = (try? Data(contentsOf: DownloadFiles.index)).flatMap { try? JSONDecoder().decode([DownloadItem].self, from: $0) } ?? []
        if let i = list.first(where: { $0.id == id }) {
            if code != 200 && code != 206 { why = "HTTP \(code)" } else { do { try DownloadFiles.accept(at, i.file) } catch { why = error.localizedDescription } }
        } else { why = "removed" }
        Task { @MainActor [why] in self.httpEnded(id, why, wrongFile: why != nil) }
    }
    nonisolated func urlSession(_ s: URLSession, task t: URLSessionTask, didCompleteWithError error: Error?) {
        guard let id = t.taskDescription, let error else { return }   // no error: didFinishDownloadingTo said how it went
        let e = error as NSError
        if let d = e.userInfo[NSURLSessionDownloadTaskResumeData] as? Data, FileManager.default.fileExists(atPath: DownloadFiles.dir(id).path) || e.code != NSURLErrorCancelled {
            DownloadFiles.makeDir(id)
            try? d.write(to: DownloadFiles.resume(id), options: .atomic)
        }
        let text = Redact.redact(e.localizedDescription)
        Task { @MainActor in
            if self.item(id) == nil { try? FileManager.default.removeItem(at: DownloadFiles.dir(id)) }
            self.httpEnded(id, text, wrongFile: false)
        }
    }
    nonisolated func urlSessionDidFinishEvents(forBackgroundURLSession s: URLSession) {
        Task { @MainActor in let w = self.wake; self.wake = nil; w?() }
    }
}
