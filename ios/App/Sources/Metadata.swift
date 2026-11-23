import Foundation
import HouseholdCore

/// Posters, backdrops, descriptions and episode stills from free sources that need no account or key:
/// TVmaze (series), AniList (anime), Apple iTunes Search and Wikipedia (films).
/// Only titles are sent to these services; media and viewing history never leave the home network.
/// Results are shared through the stick (collection "meta"), so each title is looked up once per household.
struct EpisodeMeta: Codable, Hashable, Sendable {
    var name: String?
    var still: String?
    var overview: String?
    var runtime: Int?
}

struct TitleMeta: Codable, Hashable, Sendable {
    var v = 2
    var source: String              // tvmaze | anilist | itunes | wikipedia | none
    var sourceId: String?
    var name: String?
    var year: Int?
    var overview: String?
    var genres: [String] = []
    var poster: String?
    var backdrop: String?
    var isAnime = false
    var episodes: [String: EpisodeMeta] = [:]   // "s1e3"
    var absoluteOrder: [String] = []            // absolute episode N → absoluteOrder[N-1]
    var link: String?
    var malId: Int?                             // MyAnimeList id (anime): AniSkip intro times
    var episodeCount: Int?
    var fetchedAt: Int64

    init(source: String, fetchedAt: Int64 = Int64(Date().timeIntervalSince1970 * 1000)) {
        self.source = source; self.fetchedAt = fetchedAt
    }

    var attribution: String {
        switch source {
        case "tvmaze": return "Imagini și descrieri: TVmaze (CC BY-SA 4.0)"
        case "anilist": return "Imagini și descrieri: AniList"
        case "itunes": return "Imagine și descriere: Apple iTunes"
        case "wikipedia": return "Imagine și descriere: Wikipedia (CC BY-SA 4.0)"
        default: return ""
        }
    }

    func record(titleKey: String) -> Record {
        var r = ((try? JSONEncoder().encode(self)).flatMap { try? JSONSerialization.jsonObject(with: $0) } as? Record) ?? [:]
        r["titleKey"] = titleKey
        return r
    }

    init?(record: Record) {
        var r = [String: Any]()
        for (k, v) in record where !["hlc", "crc", "device", "key", "schema", "titleKey"].contains(k) { r[k] = v }
        guard let d = JSON.data(r), let m = try? JSONDecoder().decode(TitleMeta.self, from: d) else { return nil }
        self = m
    }
}

@MainActor
final class MetaService: ObservableObject {
    @Published private(set) var byKey: [String: TitleMeta] = [:] {
        didSet {
            version &+= 1
            let anime = byKey.reduce(into: 0) { h, kv in if kv.value.isAnime { h ^= kv.key.hashValue } }
            if anime != animeHash { animeHash = anime; kindsVersion &+= 1 }
        }
    }
    /// Change counters for the home screen: `version` on any change (pictures), `kindsVersion` only when the set of
    /// titles shown as anime changed (that moves titles between rows).
    private(set) var version = 0, kindsVersion = 0
    private var animeHash = 0
    @Published private(set) var busy = false
    private var loadedShared = false
    private let localURL = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("meta-v1.json")

    init() {
        if let d = try? Data(contentsOf: localURL), let m = try? JSONDecoder().decode([String: TitleMeta].self, from: d) { byKey = m }
    }

    func meta(_ t: Title) -> TitleMeta? { meta(key: t.key) }
    #if DEBUG
    /// Self-test only.
    func setForTest(_ key: String, _ m: TitleMeta?) { byKey[key] = m }
    #endif
    func meta(key: String) -> TitleMeta? { byKey[key].flatMap { $0.source == "none" ? nil : $0 } }
    func displayKind(_ t: Title) -> String { t.kind == "show" && (byKey[t.key]?.isAnime ?? false) ? "anime" : t.kind }
    func displayName(_ t: Title) -> String { t.title }

    func episode(_ e: Entry) -> EpisodeMeta? {
        guard let m = byKey[e.titleKey] else { return nil }
        if let ep = e.parsed.episodes?.first, let x = m.episodes["s\(e.parsed.season ?? 1)e\(ep)"] { return x }
        if let a = e.parsed.absolute, a >= 1, a <= m.absoluteOrder.count { return m.episodes[m.absoluteOrder[a - 1]] }
        if let ep = e.parsed.episodes?.first, e.parsed.season == nil, ep >= 1, ep <= m.absoluteOrder.count { return m.episodes[m.absoluteOrder[ep - 1]] }
        return nil
    }

    static func storeKey(_ titleKey: String) -> String { "m" + String(SHA256Hasher.hex(titleKey).prefix(24)) }

    /// Loads what the household already found (from the stick), then looks up the titles still missing.
    func ensure(model: AppModel, force: Bool = false) async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        if force { byKey = [:]; loadedShared = true }
        if !loadedShared, let s = model.store {
            if let all = try? await s.getAll("meta") {
                var map = byKey
                for (_, r) in all {
                    guard let tk = r["titleKey"] as? String, let m = TitleMeta(record: r) else { continue }
                    if (map[tk]?.fetchedAt ?? -1) < m.fetchedAt { map[tk] = m }
                }
                byKey = map
                saveLocal()
            }
            loadedShared = true
        }
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        let todo = model.library.titles.values.filter { t in
            guard let m = byKey[t.key] else { return true }
            return (m.source == "none" && now - m.fetchedAt > 3 * 86_400_000) || (m.isAnime && m.malId == nil && m.v < 2)
        }.sorted { $0.title < $1.title }
        await lookUp(todo, model: model)
        if !AppModel.isDemo { await SkipService.shared.prefetch(model: model, meta: self) }
    }

    private func lookUp(_ todo: [Title], model: AppModel) async {
        var i = 0
        while i < todo.count {
            let chunk = Array(todo[i..<min(i + 4, todo.count)])
            i += 4
            let results = await withTaskGroup(of: (String, TitleMeta?).self) { g -> [(String, TitleMeta?)] in
                for t in chunk { g.addTask { (t.key, await MetaProviders.fetch(t)) } }
                var out = [(String, TitleMeta?)]()
                for await r in g { out.append(r) }
                return out
            }
            for (k, m) in results {
                guard let m else { continue }   // network problem: try again next time
                byKey[k] = m
                if let s = model.store { _ = try? await s.put("meta", MetaService.storeKey(k), m.record(titleKey: k)) }
            }
            saveLocal()
        }
    }

    private func saveLocal() {
        if let d = try? JSONEncoder().encode(byKey) { try? d.write(to: localURL, options: .atomic) }
    }
}

enum MetaProviders {
    static let session: URLSession = {
        let c = URLSessionConfiguration.default
        c.timeoutIntervalForRequest = 15
        c.httpAdditionalHeaders = ["User-Agent": "Filmoteca/0.2 (personal home media player)"]
        return URLSession(configuration: c)
    }()
    struct Transient: Error {}

    static func json(_ url: URL, post body: Data? = nil) async throws -> Any? {
        var req = URLRequest(url: url)
        if let body {
            req.httpMethod = "POST"; req.httpBody = body
            req.setValue("application/json", forHTTPHeaderField: "Content-Type"); req.setValue("application/json", forHTTPHeaderField: "Accept")
        }
        let (data, resp) = try await session.data(for: req)
        let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
        if code == 404 { return nil }
        if code == 429 || code >= 500 { throw Transient() }
        return try? JSONSerialization.jsonObject(with: data)
    }

    static func clean(_ t: Title) -> (q: String, year: Int?) {
        var q = t.title, y = t.year
        if let r = q.range(of: #"\s*[\(\[]?((19|20)\d{2})[\)\]]?\s*$"#, options: .regularExpression) {
            if y == nil { y = Int(q[r].filter(\.isNumber)) }
            q.removeSubrange(r)
        }
        q = q.replacingOccurrences(of: #"[._]+"#, with: " ", options: .regularExpression).trimmingCharacters(in: .whitespaces)
        return (q.isEmpty ? t.title : q, y)
    }

    /// nil = could not reach the service (retry later); a "none" record = nothing found.
    static func fetch(_ t: Title) async -> TitleMeta? {
        let (q, y) = clean(t)
        do {
            switch t.kind {
            case "movie":
                if let m = try await itunesMovie(q, y) { return m }
                if let m = try await wikipedia(q, y) { return m }
            case "anime":
                if var m = try await anilist(q, y) {
                    if let tv = try? await tvmaze(q, nil, withImages: false) { m.episodes = tv.episodes; m.absoluteOrder = tv.absoluteOrder }
                    return m
                }
                if var m = try await tvmaze(q, y) { m.isAnime = true; return m }
            default:
                if var m = try await tvmaze(q, y) {
                    // series TVmaze calls anime also get their MyAnimeList id (AniSkip intro times)
                    if m.isAnime, m.malId == nil, let a = try? await anilist(q, m.year ?? y) { m.malId = a.malId; m.episodeCount = a.episodeCount }
                    return m
                }
                if let m = try await anilist(q, y) { return m }
            }
            return TitleMeta(source: "none")
        } catch {
            return nil
        }
    }

    static func enc(_ s: String) -> String { s.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? s }

    static func tvmaze(_ q: String, _ y: Int?, withImages: Bool = true) async throws -> TitleMeta? {
        guard let arr = try await json(URL(string: "https://api.tvmaze.com/search/shows?q=\(enc(q))")!) as? [[String: Any]] else { return nil }
        let shows = arr.compactMap { $0["show"] as? [String: Any] }
        func yearOf(_ s: [String: Any]) -> Int? { (s["premiered"] as? String).flatMap { Int($0.prefix(4)) } }
        let byYear = y.flatMap { yy in shows.first { yearOf($0) == yy } }
        guard let show = byYear ?? shows.first, let id = show["id"] as? Int else { return nil }
        var m = TitleMeta(source: "tvmaze")
        m.sourceId = String(id)
        m.name = show["name"] as? String
        m.year = yearOf(show)
        m.overview = stripHTML(show["summary"] as? String)
        m.genres = show["genres"] as? [String] ?? []
        m.isAnime = m.genres.contains("Anime")
        m.poster = (show["image"] as? [String: Any])?["original"] as? String
        m.link = show["url"] as? String
        if withImages, let imgs = try? await json(URL(string: "https://api.tvmaze.com/shows/\(id)/images")!) as? [[String: Any]] {
            let bgs = imgs.filter { $0["type"] as? String == "background" }
            let pick = bgs.first { $0["main"] as? Bool == true } ?? bgs.first
            m.backdrop = ((pick?["resolutions"] as? [String: Any])?["original"] as? [String: Any])?["url"] as? String
        }
        if let eps = try? await json(URL(string: "https://api.tvmaze.com/shows/\(id)/episodes")!) as? [[String: Any]] {
            for e in eps {
                guard let s = e["season"] as? Int, let n = e["number"] as? Int else { continue }
                let k = "s\(s)e\(n)"
                m.episodes[k] = EpisodeMeta(name: e["name"] as? String,
                                            still: (e["image"] as? [String: Any])?["original"] as? String,
                                            overview: stripHTML(e["summary"] as? String).map { String($0.prefix(320)) },
                                            runtime: e["runtime"] as? Int)
                m.absoluteOrder.append(k)
            }
        }
        return m
    }

    static func anilist(_ q: String, _ y: Int?) async throws -> TitleMeta? {
        let query = "query($s:String,$y:Int){Media(search:$s,type:ANIME,seasonYear:$y){id idMal episodes siteUrl title{romaji english} coverImage{extraLarge} bannerImage description(asHtml:false) genres startDate{year}}}"
        func run(_ yy: Int?) async throws -> [String: Any]? {
            var vars: [String: Any] = ["s": q]
            if let yy { vars["y"] = yy }
            let body = try JSONSerialization.data(withJSONObject: ["query": query, "variables": vars])
            return ((try await json(URL(string: "https://graphql.anilist.co")!, post: body) as? [String: Any])?["data"] as? [String: Any])?["Media"] as? [String: Any]
        }
        var media = try await run(y)
        if media == nil, y != nil { media = try await run(nil) }
        guard let mm = media, let id = mm["id"] as? Int else { return nil }
        var m = TitleMeta(source: "anilist")
        m.sourceId = String(id)
        let t = mm["title"] as? [String: Any]
        m.name = (t?["english"] as? String) ?? (t?["romaji"] as? String)
        m.year = (mm["startDate"] as? [String: Any])?["year"] as? Int
        m.overview = stripHTML(mm["description"] as? String)
        m.genres = mm["genres"] as? [String] ?? []
        m.isAnime = true
        m.poster = (mm["coverImage"] as? [String: Any])?["extraLarge"] as? String
        m.backdrop = mm["bannerImage"] as? String
        m.link = mm["siteUrl"] as? String
        m.malId = mm["idMal"] as? Int
        m.episodeCount = mm["episodes"] as? Int
        return m
    }

    static func itunesMovie(_ q: String, _ y: Int?) async throws -> TitleMeta? {
        guard let o = try await json(URL(string: "https://itunes.apple.com/search?term=\(enc(q))&media=movie&entity=movie&limit=15")!) as? [String: Any],
              let results = o["results"] as? [[String: Any]], !results.isEmpty else { return nil }
        func yearOf(_ r: [String: Any]) -> Int? { (r["releaseDate"] as? String).flatMap { Int($0.prefix(4)) } }
        let byYear = y.flatMap { yy in results.first { yearOf($0) == yy } }
        let byName = results.first { ($0["trackName"] as? String)?.lowercased() == q.lowercased() }
        guard let r = byYear ?? byName ?? results.first else { return nil }
        var m = TitleMeta(source: "itunes")
        m.sourceId = (r["trackId"] as? Int).map(String.init)
        m.name = r["trackName"] as? String
        m.year = yearOf(r)
        m.overview = r["longDescription"] as? String
        m.genres = [r["primaryGenreName"] as? String].compactMap { $0 }
        m.poster = (r["artworkUrl100"] as? String)?.replacingOccurrences(of: "100x100bb", with: "600x900bb")
        m.link = r["trackViewUrl"] as? String
        return m.poster == nil ? nil : m
    }

    static func wikipedia(_ q: String, _ y: Int?) async throws -> TitleMeta? {
        var cands = [String]()
        if let y { cands.append("\(q) (\(y) film)") }
        cands += ["\(q) (film)", q]
        for c in cands {
            let path = c.replacingOccurrences(of: " ", with: "_").addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: "_()-'"))) ?? c
            guard let o = try await json(URL(string: "https://en.wikipedia.org/api/rest_v1/page/summary/\(path)")!) as? [String: Any],
                  o["type"] as? String == "standard",
                  let img = (o["originalimage"] as? [String: Any])?["source"] as? String else { continue }
            var m = TitleMeta(source: "wikipedia")
            m.name = (o["title"] as? String)?.replacingOccurrences(of: #"\s*\(.*\)$"#, with: "", options: .regularExpression)
            m.year = y
            m.overview = o["extract"] as? String
            m.poster = img
            m.link = ((o["content_urls"] as? [String: Any])?["desktop"] as? [String: Any])?["page"] as? String
            return m
        }
        return nil
    }

    static func stripHTML(_ s: String?) -> String? {
        guard var t = s, !t.isEmpty else { return nil }
        t = t.replacingOccurrences(of: #"<br\s*/?>"#, with: "\n", options: .regularExpression)
        t = t.replacingOccurrences(of: #"<[^>]+>"#, with: "", options: .regularExpression)
        for (a, b) in [("&amp;", "&"), ("&quot;", "\""), ("&#39;", "'"), ("&apos;", "'"), ("&lt;", "<"), ("&gt;", ">"), ("&nbsp;", " ")] { t = t.replacingOccurrences(of: a, with: b) }
        t = t.replacingOccurrences(of: #"\n{3,}"#, with: "\n\n", options: .regularExpression).trimmingCharacters(in: .whitespacesAndNewlines)
        return t.isEmpty ? nil : t
    }
}
