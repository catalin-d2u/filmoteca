import Foundation

/// Library grouping (port of core/src/library.js).
public struct MediaFile: Codable, Hashable, Sendable {
    public var itemId: String, path: String, size: Int64, mtime: Int64?
    public var smbPath: String?, dlnaURL: String?, durationMs: Int?, subtitles: [SubtitleTrack]
    public init(itemId: String, path: String, size: Int64, mtime: Int64? = nil, smbPath: String? = nil, dlnaURL: String? = nil, durationMs: Int? = nil, subtitles: [SubtitleTrack] = []) {
        self.itemId = itemId; self.path = path; self.size = size; self.mtime = mtime; self.smbPath = smbPath; self.dlnaURL = dlnaURL; self.durationMs = durationMs; self.subtitles = subtitles
    }
}
public struct Entry: Identifiable, Hashable, Sendable { public var id: String { file.itemId }; public var file: MediaFile; public var parsed: ParsedName; public var kind: String; public var titleKey: String; public var sortKey: Int
    public var fileName: String { file.path.components(separatedBy: "/").last ?? file.path } }
public struct Title: Identifiable, Hashable, Sendable { public var id: String { key }; public var key: String, kind: String, title: String, year: Int?, entries: [Entry] }

public struct Correction: Codable, Sendable {
    public var kind: String?, title: String?, year: Int?, season: Int?, episodes: [Int]?, absolute: Int?
    public init(kind: String? = nil, title: String? = nil, year: Int? = nil, season: Int? = nil, episodes: [Int]? = nil, absolute: Int? = nil) {
        self.kind = kind; self.title = title; self.year = year; self.season = season; self.episodes = episodes; self.absolute = absolute
    }
}

public struct Library: Sendable {
    public var movies = [Title](), shows = [Title](), anime = [Title](), byItem = [String: Entry](), titles = [String: Title]()
    public init() {}
    public init(files: [MediaFile], corrections: [String: Correction] = [:]) {
        var titles = [String: Title]()
        let series = Naming.findSeries(files.map { $0.path })
        for f in files where byItem[f.itemId] == nil {
            var p = Naming.parse(f.path, series: series[f.path])
            if let c = corrections[f.itemId] {
                if let v = c.kind { p.kind = v }; if let v = c.title { p.title = v }; if let v = c.year { p.year = v }
                if let v = c.season { p.season = v }; if let v = c.episodes { p.episodes = v }; if let v = c.absolute { p.absolute = v }
            }
            let kind = p.kind == "anime" ? "anime" : ((p.season != nil || p.episodes != nil || p.absolute != nil) && p.kind != "movie") ? "show" : (p.kind == "show" ? "show" : "movie")
            let key = kind + ":" + Naming.showKey(p.title) + (kind == "movie" && p.year != nil ? ":\(p.year!)" : "")
            // in Double, then clamped: a folder called "Season 99999999999999" must not overflow (and stop the app)
            let sk = Int(Num.clamp(Double(p.season ?? 0) * 100000 + Double(p.episodes?.first ?? p.absolute ?? 0)) ?? 0)
            let e = Entry(file: f, parsed: p, kind: kind, titleKey: key, sortKey: sk)
            byItem[f.itemId] = e
            titles[key, default: Title(key: key, kind: kind, title: p.title, year: p.year, entries: [])].entries.append(e)
        }
        for (k, var t) in titles {
            t.entries.sort { $0.sortKey != $1.sortKey ? $0.sortKey < $1.sortKey : $0.fileName < $1.fileName }
            titles[k] = t
            switch t.kind { case "movie": movies.append(t); case "anime": anime.append(t); default: shows.append(t) }
        }
        let byTitle: (Title, Title) -> Bool = { $0.title.compare($1.title, locale: Locale(identifier: "ro")) == .orderedAscending }
        movies.sort(by: byTitle); shows.sort(by: byTitle); anime.sort(by: byTitle)
        self.titles = titles
    }
    public func nextEpisode(after itemId: String) -> Entry? {
        guard let e = byItem[itemId], e.kind != "movie", let list = titles[e.titleKey]?.entries, let idx = list.firstIndex(where: { $0.id == itemId }) else { return nil }
        let last = e.sortKey + max(0, (e.parsed.episodes?.count ?? 1) - 1)
        return list[(idx + 1)...].first { $0.sortKey > last }
    }
    /// The episode before this one ("Episodul anterior"): the closest earlier file of the same title, nil on the first.
    public func previousEpisode(before itemId: String) -> Entry? {
        guard let e = byItem[itemId], e.kind != "movie", let list = titles[e.titleKey]?.entries, let idx = list.firstIndex(where: { $0.id == itemId }) else { return nil }
        return list[..<idx].last { $0.sortKey < e.sortKey }
    }
    public static func episodeLabel(_ e: Entry) -> String {
        let p = e.parsed
        if let eps = p.episodes, let first = eps.first, let last = eps.last {   // a correction can leave an empty list
            return "S" + Num.pad2(p.season ?? 0) + "E" + Num.pad2(first) + (eps.count > 1 ? "–E" + Num.pad2(last) : "")
        }
        if let a = p.absolute { return "Ep. \(a)" }
        return e.fileName
    }
}

public enum Redact {
    public static func redact(_ s: String) -> String {
        var t = Naming.replace(#"([a-z][a-z0-9+.-]*://)([^/\s:@]+)(:[^/\s@]*)?@"#, s, "$1***@")
        t = Naming.replace(#"((?:password|passwd|pass|pwd|token|api[_-]?key|secret|authorization)["']?\s*[:=]\s*["']?)[^"'&\s,}]+"#, t, "$1***")
        return Naming.replace(#"([?&](?:api_key|key|token|sig|signature|auth)=)[^&\s]+"#, t, "$1***")
    }
}
