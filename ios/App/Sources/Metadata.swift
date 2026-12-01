import Foundation
import HouseholdCore

/// Posters, backdrops, descriptions and episode stills from free sources that need no account or key:
/// TVmaze (series), AniList (anime), Apple iTunes Search and Wikipedia (films); IMDb ids from TVmaze and Wikidata,
/// IMDb ratings from IMDb's own ratings file (downloaded whole, so IMDb never learns the titles).
/// Only titles are sent to these services; media and viewing history never leave the home network.
/// Results are shared through the stick (collection "meta"), so each title is looked up once per household.
struct EpisodeMeta: Codable, Hashable, Sendable {
    var name: String?
    var still: String?
    var overview: String?
    var runtime: Int?
}

struct TitleMeta: Codable, Hashable, Sendable {
    static let version = 3          // 3: first and last year, still running, IMDb id
    var v = TitleMeta.version
    var source: String              // tvmaze | anilist | itunes | wikipedia | none
    var sourceId: String?
    var name: String?
    var year: Int?
    var endYear: Int?               // last year of a finished series
    var running: Bool?              // series still airing
    var imdbId: String?             // "tt0434665"; optional fields, so lookups saved before 0.3.7 still read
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
        case "tvmaze": return L("Imagini și descrieri: TVmaze (CC BY-SA 4.0)", "Pictures and descriptions: TVmaze (CC BY-SA 4.0)")
        case "anilist": return L("Imagini și descrieri: AniList", "Pictures and descriptions: AniList")
        case "itunes": return L("Imagine și descriere: Apple iTunes", "Picture and description: Apple iTunes")
        case "wikipedia": return L("Imagine și descriere: Wikipedia (CC BY-SA 4.0)", "Picture and description: Wikipedia (CC BY-SA 4.0)")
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
    /// IMDb ratings of the household's titles (shared record on the stick, refreshed weekly).
    @Published private(set) var ratings: RatingsRecord?
    private var loadedShared = false
    private var ratingsBusy = false, ratingsReadAt: Date?, ratingsFailAt: Date?
    private let localURL = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("meta-v1.json")
    private let ratingsURL = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("ratings-v1.json")

    init() {
        if let d = try? Data(contentsOf: localURL), let m = try? JSONDecoder().decode([String: TitleMeta].self, from: d) { byKey = m }
        if let d = try? Data(contentsOf: ratingsURL), let r = (try? JSONSerialization.jsonObject(with: d)) as? Record { ratings = RatingsRecord(record: r) }
    }

    /// "2004–2012", "2021–prezent" or "2010".
    func years(_ t: Title) -> String {
        let m = meta(t)
        return TitleInfo.yearsLabel(year: m?.year, endYear: m?.endYear, running: m?.running, fallbackYear: t.year)
    }
    /// IMDb rating as "8,2", or "".
    func rating(_ t: Title) -> String { let r = TitleInfo.ratingText(ratings?.rating(meta(t)?.imdbId)?.rating); return AppLanguage.isEnglish ? r.replacingOccurrences(of: ",", with: ".") : r }
    func attribution(_ t: Title) -> String {
        let a = meta(t)?.attribution ?? ""
        return rating(t).isEmpty ? a : a + (a.isEmpty ? "" : " · ") + L("Nota IMDb: ", "IMDb rating: ") + ImdbRatings.notice
    }
    #if DEBUG
    /// Demo screens and self-test only.
    func setRatingsForTest(_ r: RatingsRecord?) { ratings = r; ratingsReadAt = nil; ratingsFailAt = nil }
    func clearForTest() { byKey = [:] }
    #endif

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
        let todo = model.library.titles.values.filter { t in MetaService.needsLookup(byKey[t.key], now: now) }.sorted { $0.title < $1.title }
        await lookUp(todo, model: model)
        Task { await self.refreshRatings(model: model) }   // in the background, not part of "busy" (the demo screens too: a live check in CI)
        if !AppModel.isDemo { await SkipService.shared.prefetch(model: model, meta: self) }
    }

    /// Never looked up, "nothing found" more than three days ago, or found before the years and the IMDb id were kept
    /// (same rule as needsLookup in core/src/meta.js).
    nonisolated static func needsLookup(_ m: TitleMeta?, now: Int64) -> Bool {
        guard let m else { return true }
        return m.source == "none" ? now - m.fetchedAt > 3 * 86_400_000 : m.v < TitleMeta.version
    }

    /// What to keep after a new lookup: the new answer, unless it found nothing where an older lookup had found the title.
    nonisolated static func merge(_ old: TitleMeta?, _ fresh: TitleMeta) -> TitleMeta {
        guard fresh.source == "none", var keep = old, keep.source != "none" else { return fresh }
        keep.v = TitleMeta.version
        return keep
    }

    /// IMDb ratings: the shared record on the stick, read at most every half hour; when it is a week old, or titles were
    /// found since, IMDb's ratings file is downloaded again and only the household's titles are kept.
    func refreshRatings(model: AppModel) async {
        let ids = ImdbRatings.ids(byKey.values.map { $0.imdbId })
        guard !ratingsBusy, !ids.isEmpty else { return }
        func now() -> Int64 { Int64(Date().timeIntervalSince1970 * 1000) }
        if !ImdbRatings.stale(ratings, ids: ids, now: now()), let r = ratingsReadAt, Date().timeIntervalSince(r) < 1800 { return }
        ratingsBusy = true
        defer { ratingsBusy = false }
        if let s = model.store, let r = try? await s.get(ImdbRatings.collection, ImdbRatings.key), let rec = RatingsRecord(record: r),
           rec.fetchedAt > (ratings?.fetchedAt ?? -1) {
            ratings = rec; saveRatings()
        }
        ratingsReadAt = Date()
        guard ImdbRatings.stale(ratings, ids: ids, now: now()) else { return }
        if let f = ratingsFailAt, Date().timeIntervalSince(f) < 1800 { return }
        do {
            let values = try await MetaProviders.imdbRatings(ids)
            let rec = (ratings ?? RatingsRecord(fetchedAt: 0, values: [:])).merged(values, at: now())
            ratings = rec; ratingsFailAt = nil; saveRatings()
            if let s = model.store { _ = try? await s.put(ImdbRatings.collection, ImdbRatings.key, rec.record) }
        } catch {
            ratingsFailAt = Date()
        }
    }

    private func saveRatings() {
        if let r = ratings, let d = JSON.data(r.record) { try? d.write(to: ratingsURL, options: .atomic) }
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
            for (k, fresh) in results {
                guard let fresh else { continue }   // network problem: try again next time
                let m = MetaService.merge(byKey[k], fresh)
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
        let wiki = WikiPages()
        do {
            switch t.kind {
            case "movie":
                if let m = try await itunesMovie(q, y) { return await withImdb(m, q, y, wiki) }
                if let m = try await wikipedia(q, y, wiki) { return await withImdb(m, q, y, wiki) }
            case "anime":
                if var m = try await anilist(q, y) {
                    if let tv = try? await tvmaze(q, m.year, withImages: false) { withTvmaze(&m, tv) }   // the series that started the same year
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

    /// AniList describes one season at a time; TVmaze describes the whole series, as the files on the stick usually are:
    /// its episode list, first-to-last years and IMDb id are used when both name the same series (same first year ± 1).
    static func withTvmaze(_ m: inout TitleMeta, _ tv: TitleMeta) {
        m.episodes = tv.episodes; m.absoluteOrder = tv.absoluteOrder
        if let a = m.year, let b = tv.year, abs(a - b) > 1 { return }
        m.imdbId = tv.imdbId
        if tv.running == true || tv.endYear != nil { m.running = tv.running; m.endYear = tv.endYear }
    }

    /// Wikipedia summaries already fetched for one title, so the IMDb step does not ask twice.
    final class WikiPages {
        var pages: [String: [String: Any]?] = [:]
        func summary(_ name: String) async throws -> [String: Any]? {
            if let p = pages[name] { return p }
            let path = name.replacingOccurrences(of: " ", with: "_").addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: "_()-'"))) ?? name
            let o = try await MetaProviders.json(URL(string: "https://en.wikipedia.org/api/rest_v1/page/summary/\(path)")!) as? [String: Any]
            pages.updateValue(o, forKey: name)
            return o
        }
    }
    static func filmNames(_ q: String, _ y: Int?) -> [String] { (y.map { ["\(q) (\($0) film)"] } ?? []) + ["\(q) (film)", q] }

    /// Wikidata item of a Wikipedia summary when it is about a film (from that year, give or take one).
    static func filmItem(_ o: [String: Any]?, _ y: Int?) -> String? {
        guard let o, o["type"] as? String == "standard", let item = o["wikibase_item"] as? String,
              item.range(of: #"^Q\d+$"#, options: .regularExpression) != nil else { return nil }
        let desc = o["description"] as? String ?? ""
        guard desc.range(of: "film", options: .caseInsensitive) != nil else { return nil }
        if let y, let r = desc.range(of: #"\b(19|20)\d{2}\b"#, options: .regularExpression), let dy = Int(desc[r]), abs(dy - y) > 1 { return nil }
        return item
    }

    /// Films: IMDb id through Wikipedia's page about the film and its Wikidata item (property P345).
    static func withImdb(_ m: TitleMeta, _ q: String, _ y: Int?, _ wiki: WikiPages) async -> TitleMeta {
        var m = m
        let yy = m.year ?? y
        for name in filmNames(q, yy) {
            let o: [String: Any]?
            do { o = try await wiki.summary(name) } catch { return m }   // Wikipedia down: the film without its IMDb id
            guard let item = filmItem(o, yy) else { continue }
            let claims = try? await json(URL(string: "https://www.wikidata.org/w/api.php?action=wbgetclaims&format=json&property=P345&entity=\(item)")!) as? [String: Any]
            let snak = (((claims?["claims"] as? [String: Any])?["P345"] as? [[String: Any]])?.first?["mainsnak"] as? [String: Any])
            let id = (snak?["datavalue"] as? [String: Any])?["value"] as? String
            if ImdbRatings.isId(id) { m.imdbId = id }
            return m
        }
        return m
    }

    /// IMDb's ratings file, read for the ids asked for. Throws when it could not be downloaded or unpacked.
    static func imdbRatings(_ ids: [String]) async throws -> [String: ImdbRating?] {
        var req = URLRequest(url: ImdbRatings.url)
        req.timeoutInterval = 60
        let (data, resp) = try await session.data(for: req)
        guard (resp as? HTTPURLResponse)?.statusCode == 200 else { throw Transient() }
        return try await Task.detached(priority: .utility) { try MetaProviders.decodeRatings(data, ids: ids, minBytes: 1_000_000) }.value
    }
    /// Unpacks the gzip file (unless URLSession already did) and keeps the ids asked for; minBytes guards against a cut file.
    static func decodeRatings(_ data: Data, ids: [String], minBytes: Int = 0) throws -> [String: ImdbRating?] {
        var tsv = data
        if let payload = ImdbRatings.gzipPayload(data) {
            guard let d = try? (Data(payload) as NSData).decompressed(using: .zlib) as Data else { throw Transient() }
            tsv = d
        }
        guard tsv.count >= minBytes else { throw Transient() }
        return ImdbRatings.scan(tsv, ids: ids)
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
        let status = show["status"] as? String
        m.running = status == "Running"
        let imdb = (show["externals"] as? [String: Any])?["imdb"] as? String
        m.imdbId = ImdbRatings.isId(imdb) ? imdb : nil
        if withImages, let imgs = try? await json(URL(string: "https://api.tvmaze.com/shows/\(id)/images")!) as? [[String: Any]] {
            let bgs = imgs.filter { $0["type"] as? String == "background" }
            let pick = bgs.first { $0["main"] as? Bool == true } ?? bgs.first
            m.backdrop = ((pick?["resolutions"] as? [String: Any])?["original"] as? [String: Any])?["url"] as? String
        }
        var lastAired: Int?
        if let eps = try? await json(URL(string: "https://api.tvmaze.com/shows/\(id)/episodes")!) as? [[String: Any]] {
            for e in eps {
                guard let s = e["season"] as? Int, let n = e["number"] as? Int else { continue }
                let k = "s\(s)e\(n)"
                m.episodes[k] = EpisodeMeta(name: e["name"] as? String,
                                            still: (e["image"] as? [String: Any])?["original"] as? String,
                                            overview: stripHTML(e["summary"] as? String).map { String($0.prefix(320)) },
                                            runtime: e["runtime"] as? Int)
                m.absoluteOrder.append(k)
                if let y = (e["airdate"] as? String).flatMap({ Int($0.prefix(4)) }), y > (lastAired ?? 0) { lastAired = y }
            }
        }
        // last year: the last regular episode's (TVmaze's "ended" can be a later special or film, Breaking Bad 2019)
        m.endYear = status == "Ended" ? lastAired ?? (show["ended"] as? String).flatMap { Int($0.prefix(4)) } : nil
        return m
    }

    static func anilist(_ q: String, _ y: Int?) async throws -> TitleMeta? {
        let query = "query($s:String,$y:Int){Media(search:$s,type:ANIME,seasonYear:$y){id idMal episodes siteUrl title{romaji english} coverImage{extraLarge} bannerImage description(asHtml:false) genres startDate{year} endDate{year} status}}"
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
        let status = mm["status"] as? String
        m.running = status == "RELEASING"
        m.endYear = status == "FINISHED" ? (mm["endDate"] as? [String: Any])?["year"] as? Int : nil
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

    static func wikipedia(_ q: String, _ y: Int?, _ wiki: WikiPages) async throws -> TitleMeta? {
        for c in filmNames(q, y) {
            guard let o = try await wiki.summary(c),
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
