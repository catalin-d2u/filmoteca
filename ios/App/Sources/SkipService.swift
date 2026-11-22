import Foundation
import HouseholdCore

/// Intro and end-credits times on iPhone/iPad (rules in HouseholdCore/Skips.swift, the same as on the TVs).
/// Only what the app finds by itself: chapters in the file, then AniSkip (answers shared through the stick, collection
/// "skips"). Hand-made marks were dropped; old ones on the stick are left alone and ignored.
/// AniSkip is asked in the background, per title, for every episode in the library, never when an episode starts,
/// so it never learns what is being watched.
@MainActor
final class SkipService {
    static let shared = SkipService()
    private var skips: [String: Record] = [:]   // titleKey → AniSkip record
    private var loaded = false, busy = false
    private let localURL = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("skips-v1.json")
    private static let perPass = 120

    private init() {
        if let d = try? Data(contentsOf: localURL), let o = try? JSONSerialization.jsonObject(with: d) as? [String: Any] {
            skips = o["skips"] as? [String: Record] ?? [:]
        }
    }
    private func saveLocal() {
        if let d = try? JSONSerialization.data(withJSONObject: ["skips": skips]) { try? d.write(to: localURL, options: .atomic) }
    }
    private static func clean(_ r: Record) -> Record { r.filter { !["hlc", "crc", "device", "key", "schema"].contains($0.key) } }

    func load(model: AppModel) async {
        guard !loaded, let s = model.store else { return }
        if let all = try? await s.getAll("skips") { for (_, r) in all { if let tk = r["titleKey"] as? String { skips[tk] = Self.clean(r) } } }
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
    }

    func times(for e: Entry, chapters: [Skips.Chapter], durationMs: Int64, meta: TitleMeta?) -> Skips.Times {
        var list: [Skips.AniskipItem]? = nil
        if let m = meta, let mal = m.malId,
           let n = Skips.aniskipEpisode(malId: mal, episodeCount: m.episodeCount, absoluteOrder: m.absoluteOrder, parsed: e.parsed) {
            list = Skips.aniskipList(skips[e.titleKey], malId: mal, episode: n)
        }
        return Skips.resolve(itemId: e.id, marks: nil, chapters: chapters, aniskip: list, durationMs: durationMs)
    }
}
