import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// Episodes kept on the phone for the road ("Descărcate"): the parts without a screen, so they run in `swift test`.

/// The stick while it can't be reached: every call fails at once. A viewing that runs on it saves its spot only on the
/// phone (persistQueue); AppModel delivers that save when the stick answers again.
public struct OfflineShare: ShareAdapter {
    public init() {}
    private var gone: CoreError { .offline("the stick can't be reached") }
    public func list(_ dir: String) async throws -> [String] { throw gone }
    public func read(_ path: String) async throws -> Data { throw gone }
    public func writeNew(_ path: String, _ data: Data) async throws { throw gone }
    public func remove(_ path: String) async throws { throw gone }
    public func mkdirp(_ dir: String) async throws { throw gone }
}

/// A save waiting on the phone for the stick (one per profile and item, the newest).
public struct WaitingSave {
    public var body: Record, createdAt: Int64, observed: String
    /// Made without the stick: it wins over anything played earlier, not only over what this phone had read.
    public var offline: Bool
    public init(body: Record, createdAt: Int64, observed: String, offline: Bool = true) { self.body = body; self.createdAt = createdAt; self.observed = observed; self.offline = offline }
}

public enum OfflineProgress {
    /// What the profile watched, with the saves still waiting on this phone laid over it: a spot reached on the road is
    /// the one shown and resumed. The stick's version stays in "basis"; "hlc" is only for sorting on this phone.
    public static func overlay(_ base: [String: Record], waiting: [WaitingSave], device: String) -> [String: Record] {
        var out = base
        for w in waiting {
            guard let id = w.body["itemId"] as? String, !id.isEmpty else { continue }
            let at = ProgressRules.validMs(w.body["at"]) ?? max(0, w.createdAt)
            // another device saved something this viewing never saw, played later: the waiting save will lose to it
            // (ProgressSession.flush), so it is not shown either
            if let cur = base[id], HLC.compare(cur["hlc"] as? String, w.observed) > 0, HLC.parse(cur["hlc"] as? String ?? "")?.device != device,
               !(w.offline && at > ProgressRules.playedAt(cur)) { continue }
            // this phone itself played it later (a save of an earlier viewing, not delivered yet)
            if let cur = base[id], HLC.compare(cur["hlc"] as? String, w.observed) > 0, ProgressRules.playedAt(cur) > at { continue }
            var r = w.body
            r["hlc"] = HLC.format(at, 0, device)
            r["waiting"] = true
            out[id] = r
        }
        return out
    }
    /// The stick's version a viewing without the stick starts from: that of the save already waiting for this item, else
    /// the one of the record last read from the stick.
    public static func observed(known: Record?, waiting: WaitingSave?) -> String {
        if let w = waiting { return w.observed }
        if (known?["waiting"] as? Bool) == true { return known?["basis"] as? String ?? "" }
        return known?["hlc"] as? String ?? ""
    }
}

public enum DownloadPlan {
    /// The next `count` episodes from `first` on that were not watched and are not on the phone yet (nil: all of them).
    /// `sameSeason`: only the season of `first` ("Tot restul sezonului"). Two files of the same episode count once.
    public static func next(_ entries: [Entry], from first: Entry, count: Int?, sameSeason: Bool = false, skip: (Entry) -> Bool) -> [Entry] {
        var out = [Entry](), seen = Set<Int>()
        for e in entries where e.sortKey >= first.sortKey {
            if let c = count, out.count >= max(0, c) { break }
            if sameSeason && (e.parsed.season ?? 1) != (first.parsed.season ?? 1) { continue }
            if e.sortKey == first.sortKey && e.id != first.id && e.kind != "movie" { continue }
            if e.sortKey != 0 && !seen.insert(e.sortKey).inserted { continue }
            if skip(e) { continue }
            out.append(e)
        }
        return out
    }
    /// Room asked for beyond the episodes themselves, so the phone is never filled to the brim.
    public static let spare: Int64 = 500_000_000
    public static func fits(_ bytes: Int64, free: Int64) -> Bool { bytes >= 0 && free - spare >= bytes }
}

/// Finds files of the library on the router's media server, by exact size (the caller then checks the content). iOS
/// downloads with the screen off only over HTTP, and the media server is the router's HTTP way to the stick.
public enum DlnaFinder {
    public struct Wanted: Sendable { public var id: String, size: Int64, name: String
        public init(id: String, size: Int64, name: String) { self.id = id; self.size = size; self.name = name } }
    /// Folders of music and pictures are left out; the ones that name videos come first ("All Video" lists everything).
    static func rank(_ title: String) -> Int {
        let t = title.lowercased()
        if t.range(of: "music|muzic|audio|picture|photo|image|poze|imagini", options: .regularExpression) != nil { return 2 }
        return t.contains("all video") ? 0 : t.contains("video") ? 0 : 1
    }
    /// id → addresses of files with the same size, the ones with the same name first. Stops when every file has one, or
    /// after `maxRequests` questions.
    public static func find(_ wanted: [Wanted], on server: DlnaServer, maxRequests: Int = 300,
                            fetch: (URLRequest) async throws -> Data) async throws -> [String: [String]] {
        var found = [String: [(url: String, named: Bool)]]()
        var queue = ["0"], late = [String](), seen: Set<String> = ["0"], asked = 0
        let bySize = Dictionary(grouping: wanted, by: { $0.size })
        func complete() -> Bool { wanted.allSatisfy { w in found[w.id]?.contains { $0.named } ?? false } }
        while !(queue.isEmpty && late.isEmpty), asked < maxRequests, !complete() {
            let id = queue.isEmpty ? late.removeFirst() : queue.removeFirst()
            var start = 0
            while asked < maxRequests {
                asked += 1
                let page: (containers: [DlnaContainer], items: [DlnaItem], returned: Int, total: Int)
                do { page = try DLNA.parseBrowse(try await fetch(try DLNA.browseRequest(server, objectId: id, start: start))) } catch {
                    if id == "0" { throw error }
                    break   // one folder that does not answer
                }
                for it in page.items {
                    guard let s = it.size, let ws = bySize[s], DLNA.isHttp(it.url) else { continue }
                    for w in ws where !(found[w.id]?.contains { $0.url == it.url } ?? false) {
                        let stem = (w.name as NSString).deletingPathExtension
                        found[w.id, default: []].append((it.url, it.title == stem || it.title == w.name))
                    }
                }
                for c in page.containers.sorted(by: { rank($0.title) < rank($1.title) }) where !c.id.isEmpty && seen.insert(c.id).inserted {
                    let r = rank(c.title)
                    if r == 0 { queue.insert(c.id, at: 0) } else if r == 1 { late.append(c.id) }
                }
                let got = max(page.returned, page.items.count + page.containers.count)
                start += got
                if got == 0 || start >= page.total || complete() { break }
            }
        }
        return found.mapValues { $0.sorted { $0.named && !$1.named }.map { $0.url } }
    }
}
