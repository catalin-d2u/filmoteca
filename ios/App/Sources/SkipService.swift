import Foundation
import HouseholdCore

/// Recap, intro and end-credits times on iPhone/iPad (rules in HouseholdCore/Skips.swift, the same as on the TVs).
/// Only what the app finds by itself: chapters in the file, then AniSkip (anime), then TheIntroDB and IntroDB (series,
/// by IMDb id); answers are shared through the stick (collections "skips" and "segs"). Hand-made marks were dropped.
/// The databases are asked in the background, per title, for every episode in the library, never when an episode
/// starts, so they never learn what is being watched.
@MainActor
final class SkipService {
    static let shared = SkipService()
    private var skips: [String: Record] = [:]   // titleKey → AniSkip record
    private var segs: [String: Record] = [:]    // titleKey → TheIntroDB/IntroDB record
    private var loaded = false, busy = false
    private let localURL = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("skips-v1.json")
    private static let perPass = 120
    private static let segPerPass = 60   // series episodes per app start (two questions each)

    private init() {
        if let d = try? Data(contentsOf: localURL), let o = try? JSONSerialization.jsonObject(with: d) as? [String: Any] {
            skips = o["skips"] as? [String: Record] ?? [:]
            segs = o["segs"] as? [String: Record] ?? [:]
        }
    }
    private func saveLocal() {
        if let d = JSON.data(["skips": skips, "segs": segs]) { try? d.write(to: localURL, options: .atomic) }
    }
    private static func clean(_ r: Record) -> Record { r.filter { !["hlc", "crc", "device", "key", "schema"].contains($0.key) } }

    func load(model: AppModel) async {
        guard !loaded, let s = model.store else { return }
        // the stick's records joined with this device's (every episode from both, the newer answer wins)
        if let all = try? await s.getAll("skips") { for (_, r) in all { if let tk = r["titleKey"] as? String { skips[tk] = Skips.joinRecords(skips[tk], Self.clean(r), idField: "malId") } } }
        if let all = try? await s.getAll("segs") { for (_, r) in all { if let tk = r["titleKey"] as? String { segs[tk] = Skips.joinRecords(segs[tk], Self.clean(r), idField: "imdbId") } } }
        loaded = true
        saveLocal()
    }

    /// AniSkip lookups for anime with a MyAnimeList id, after the artwork pass (at most 120 questions per app start).
    func prefetch(model: AppModel, meta: MetaService) async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        await load(model: model)
        var budget = Self.perPass
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        for t in model.library.titles.values.sorted(by: { $0.title < $1.title }) {
            guard budget > 0 else { break }
            guard let m = meta.meta(key: t.key), let mal = m.malId else { continue }
            let nums = t.entries.compactMap { Skips.aniskipEpisode(malId: mal, episodeCount: m.episodeCount, absoluteOrder: m.absoluteOrder, parsed: $0.parsed) }
            let todo = Array(Skips.aniskipTodo(skips[t.key], malId: mal, numbers: nums, now: now).prefix(budget))
            guard !todo.isEmpty else { continue }
            budget -= todo.count
            var found: [Int: [Skips.AniskipItem]] = [:], failures = 0
            for n in todo {
                if failures >= 3 { budget = 0; break }
                do { found[n] = Skips.parseAniskip(try await MetaProviders.json(Skips.aniskipURL(malId: mal, episode: n))) } catch { failures += 1 }
                try? await Task.sleep(for: .milliseconds(120))
            }
            guard !found.isEmpty else { continue }
            let rec = Skips.mergeAniskip(skips[t.key], titleKey: t.key, malId: mal, found: found, now: Int64(Date().timeIntervalSince1970 * 1000))
            skips[t.key] = rec
            saveLocal()
            if let s = model.store { _ = try? await s.put("skips", Skips.skipsKey(t.key), rec) }
        }
        await prefetchSegs(model: model, meta: meta)
    }

    /// Series (and anime numbered by season) with an IMDb id: TheIntroDB and IntroDB, after AniSkip. A database that
    /// fails 3 times is not asked again in this pass; one that did not answer for an episode is asked again later.
    private func prefetchSegs(model: AppModel, meta: MetaService) async {
        var budget = Self.segPerPass, fails = ["t": 0, "i": 0]
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        for t in model.library.titles.values.sorted(by: { $0.title < $1.title }) {
            guard budget > 0, fails["t"]! < 3 || fails["i"]! < 3 else { break }
            guard t.kind != "movie", let m = meta.meta(key: t.key), let imdb = m.imdbId, Skips.imdbOk(imdb) else { continue }
            let todo = Array(Skips.segsTodo(segs[t.key], imdbId: imdb, keys: t.entries.map { Skips.segEpisode($0.parsed) }, now: now).prefix(budget))
            guard !todo.isEmpty else { continue }
            budget -= todo.count
            var found: [String: (t: [Skips.SegItem]?, i: [Skips.SegItem]?)] = [:]
            for x in todo {
                guard let mm = x.key.wholeMatch(of: #/s(\d+)e(\d+)/#), let se = Int(mm.1), let ep = Int(mm.2) else { continue }
                let urls = Skips.segURLs(imdbId: imdb, season: se, episode: ep)
                var tl: [Skips.SegItem]? = nil, il: [Skips.SegItem]? = nil
                if x.ask.contains("t"), fails["t"]! < 3 {
                    do { tl = Skips.parseTheIntroDb(try await Self.segJSON(urls[0])) } catch { fails["t"]! += 1 }
                    try? await Task.sleep(for: .milliseconds(150))
                }
                if x.ask.contains("i"), fails["i"]! < 3 {
                    do { il = Skips.parseIntroDb(try await Self.segJSON(urls[1])) } catch { fails["i"]! += 1 }
                    try? await Task.sleep(for: .milliseconds(150))
                }
                if tl != nil || il != nil { found[x.key] = (tl, il) }
            }
            guard !found.isEmpty else { continue }
            let rec = Skips.mergeSegs(segs[t.key], titleKey: t.key, imdbId: imdb, found: found, now: Int64(Date().timeIntervalSince1970 * 1000))
            segs[t.key] = rec
            saveLocal()
            if let s = model.store { _ = try? await s.put("segs", Skips.segsKey(t.key), rec) }
        }
    }
    /// One answer from TheIntroDB / IntroDB: 404 = nothing known (an empty answer), anything but a JSON object fails.
    private static func segJSON(_ url: URL) async throws -> Any? {
        var req = URLRequest(url: url, timeoutInterval: 15)
        req.setValue("Filmoteca/0.3 (personal home media player)", forHTTPHeaderField: "User-Agent")
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        let (data, resp) = try await URLSession.shared.data(for: req)
        let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
        if code == 404 { return nil }
        guard code == 200, data.count <= 256 * 1024, let o = try JSONSerialization.jsonObject(with: data) as? [String: Any] else { throw URLError(.badServerResponse) }
        return o
    }

    func times(for e: Entry, chapters: [Skips.Chapter], durationMs: Int64, meta: TitleMeta?) -> Skips.Times {
        var list: [Skips.AniskipItem]? = nil
        if let m = meta, let mal = m.malId,
           let n = Skips.aniskipEpisode(malId: mal, episodeCount: m.episodeCount, absoluteOrder: m.absoluteOrder, parsed: e.parsed) {
            list = Skips.aniskipList(skips[e.titleKey], malId: mal, episode: n)
        }
        var seg: [Skips.SegItem]? = nil
        if let m = meta, let imdb = m.imdbId, let k = Skips.segEpisode(e.parsed) { seg = Skips.segsList(segs[e.titleKey], imdbId: imdb, key: k) }
        return Skips.resolve(itemId: e.id, marks: nil, chapters: chapters, aniskip: list, segs: seg, durationMs: durationMs)
    }
}
