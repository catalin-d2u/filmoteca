import Foundation

/// Intro and end-credits times for an episode: the "Sari peste intro" button and the next-episode countdown.
/// Same rules as /core/src/skips.js (the TV app), so marks and AniSkip answers saved on the stick by one device
/// are read the same way by every other device. Sources, best first: a mark made on this very file, chapters in
/// the file, AniSkip (anime, looked up in the background per title), a mark made on another episode of the season.
/// All times in milliseconds.
public enum Skips {
    public struct Chapter: Equatable, Sendable {
        public var start: Int64, end: Int64?, name: String
        public init(start: Int64, end: Int64?, name: String) { self.start = start; self.end = end; self.name = name }
    }
    public struct Intro: Equatable, Sendable { public var start: Int64, end: Int64, source: String }
    public struct Credits: Equatable, Sendable { public var start: Int64, source: String }
    public struct Times: Equatable, Sendable {
        public var intro: Intro?
        public var credits: Credits?
        public init(intro: Intro? = nil, credits: Credits? = nil) { self.intro = intro; self.credits = credits }
    }
    /// One AniSkip submission: type "op" or "ed", start, end and the episode length it was made for (0 = unknown).
    public struct AniskipItem: Equatable, Sendable { public var type: String, start: Int64, end: Int64, length: Int64 }

    public static let countdownSeconds = 10
    static let maxIntro: Int64 = 240_000, minIntro: Int64 = 8_000, fallbackUpNext: Int64 = 20_000, lengthTolerance: Int64 = 90_000
    static let retryEmpty: Int64 = 14 * 86_400_000

    static func words(_ s: String) -> [String] {
        s.lowercased().components(separatedBy: CharacterSet.letters.inverted).filter { !$0.isEmpty }
    }
    static func isIntroName(_ s: String) -> Bool {
        let w = words(s), joined = w.joined(separator: " ")
        if w.contains(where: { $0.hasPrefix("prolog") }) { return false }
        return w.contains { ["op", "opening", "intro", "introduction", "generic", "générique", "generique"].contains($0) } || joined.contains("title sequence")
    }
    static func isCreditsName(_ s: String) -> Bool {
        words(s).contains { ["ed", "ending", "credits", "outro", "closing"].contains($0) }
    }
    static func isPreviewName(_ s: String) -> Bool {
        let w = words(s), joined = w.joined(separator: " ")
        return w.contains { ["preview", "yokoku"].contains($0) } || joined.contains("next episode") || joined.contains("next time")
    }

    public static func fromChapters(_ chapters: [Chapter], durationMs dur: Int64) -> (intro: (Int64, Int64)?, credits: Int64?) {
        var intro: (Int64, Int64)? = nil, credits: Int64? = nil
        let ch = chapters.sorted { $0.start < $1.start }
        for (i, c) in ch.enumerated() {
            let end = c.end ?? (i + 1 < ch.count ? ch[i + 1].start : dur)
            if intro == nil, isIntroName(c.name) {
                let len = end - c.start
                if len >= minIntro, len <= maxIntro, dur == 0 || c.start < dur / 2 { intro = (c.start, end); continue }
            }
            if credits == nil, isCreditsName(c.name), !isIntroName(c.name), dur == 0 || c.start > dur / 2 { credits = c.start }
        }
        if credits == nil, dur > 0, let pv = ch.first(where: { isPreviewName($0.name) && Double($0.start) > Double(dur) * 0.75 }) { credits = pv.start }
        return (intro, credits)
    }

    // MARK: AniSkip
    public static func aniskipURL(malId: Int, episode: Int) -> URL {
        URL(string: "https://api.aniskip.com/v2/skip-times/\(malId)/\(episode)?types=op&types=ed&types=mixed-op&types=mixed-ed&episodeLength=0")!
    }
    static func num(_ v: Any?) -> Double? { (v as? NSNumber)?.doubleValue ?? (v as? Double) ?? (v as? Int).map(Double.init) }
    public static func parseAniskip(_ json: Any?) -> [AniskipItem] {
        guard let o = json as? [String: Any], let results = o["results"] as? [[String: Any]] else { return [] }
        return results.compactMap { r in
            let t = ((r["skipType"] ?? r["skip_type"]) as? String ?? "").replacingOccurrences(of: "mixed-", with: "")
            let iv = r["interval"] as? [String: Any] ?? [:]
            guard t == "op" || t == "ed", let s = num(iv["startTime"] ?? iv["start_time"]), let e = num(iv["endTime"] ?? iv["end_time"]), e > s else { return nil }
            let len = num(r["episodeLength"] ?? r["episode_length"]) ?? 0
            // AniSkip is a public database: a value too big for the clock must not stop the app
            guard let st = Num.ms(fromSeconds: s), let en = Num.ms(fromSeconds: e) else { return nil }
            return AniskipItem(type: t, start: st, end: en, length: Num.ms(fromSeconds: len) ?? 0)
        }
    }
    /// The submission made for the cut closest to this file; ones made for a much longer or shorter cut are dropped.
    public static func fromAniskip(_ list: [AniskipItem], durationMs dur: Int64) -> (intro: (Int64, Int64)?, credits: Int64?) {
        func best(_ type: String) -> AniskipItem? {
            var c = list.filter { $0.type == type }
            if dur > 0 {
                func gap(_ x: AniskipItem) -> Int64 { x.length > 0 ? abs(x.length - dur) : lengthTolerance }
                c = c.filter { $0.length == 0 || abs($0.length - dur) <= lengthTolerance }.sorted { gap($0) < gap($1) }
            }
            return c.first
        }
        var intro: (Int64, Int64)? = nil, credits: Int64? = nil
        if let op = best("op"), op.end - op.start <= maxIntro { intro = (op.start, op.end) }
        if let ed = best("ed"), dur == 0 || ed.start > dur / 2 { credits = ed.start }
        return (intro, credits)
    }
    /// AniSkip numbers episodes per MyAnimeList entry: the absolute number, while it stays inside that entry.
    public static func aniskipEpisode(malId: Int?, episodeCount: Int?, absoluteOrder: [String], parsed p: ParsedName) -> Int? {
        guard malId != nil else { return nil }
        var n: Int? = nil
        if let a = p.absolute { n = a }
        else if let eps = p.episodes, p.season == nil || p.season == 1 { n = eps.first }
        else if let e0 = p.episodes?.first, let s = p.season, let i = absoluteOrder.firstIndex(of: "s\(s)e\(e0)") { n = i + 1 }
        guard let x = n, x >= 1 else { return nil }
        if let c = episodeCount, x > c { return nil }
        return x
    }
    public static func skipsKey(_ titleKey: String) -> String { "s" + String(SHA256Hasher.hex(titleKey).prefix(24)) }
    static func int64(_ v: Any?) -> Int64? { Num.int64(v) }
    /// Shared "skips" record → episode number → submissions (record shape: {titleKey, malId, eps: {"12": {r: [[type, s, e, len]], at}}}).
    public static func aniskipList(_ rec: Record?, malId: Int, episode: Int) -> [AniskipItem]? {
        guard let rec, int64(rec["malId"]) == Int64(malId), let eps = rec["eps"] as? [String: Any], let x = eps[String(episode)] as? [String: Any],
              let r = x["r"] as? [[Any]] else { return nil }
        return r.compactMap { a in
            guard a.count >= 4, let t = a[0] as? String, let s = int64(a[1]), let e = int64(a[2]), let l = int64(a[3]) else { return nil }
            return AniskipItem(type: t, start: s, end: e, length: l)
        }
    }
    /// Episode numbers still to ask AniSkip about: never asked, or nothing known two weeks ago.
    public static func aniskipTodo(_ rec: Record?, malId: Int, numbers: [Int], now: Int64) -> [Int] {
        let eps = (rec.flatMap { int64($0["malId"]) == Int64(malId) ? $0["eps"] as? [String: Any] : nil }) ?? [:]
        var seen = Set<Int>()
        return numbers.filter { n in
            guard seen.insert(n).inserted else { return false }
            guard let x = eps[String(n)] as? [String: Any] else { return true }
            let empty = (x["r"] as? [Any])?.isEmpty ?? true
            return empty && now - (int64(x["at"]) ?? 0) > retryEmpty
        }
    }
    public static func mergeAniskip(_ rec: Record?, titleKey: String, malId: Int, found: [Int: [AniskipItem]], now: Int64) -> Record {
        var eps = (rec.flatMap { int64($0["malId"]) == Int64(malId) ? $0["eps"] as? [String: Any] : nil }) ?? [:]
        for (n, list) in found { eps[String(n)] = ["r": list.map { [$0.type, $0.start, $0.end, $0.length] as [Any] }, "at": now] as [String: Any] }
        return ["titleKey": titleKey, "malId": malId, "eps": eps]
    }

    // MARK: marks made by the household
    public static func season(_ p: ParsedName) -> Int { p.season ?? 1 }
    public static func marksKey(_ titleKey: String, season: Int) -> String { "k" + String(SHA256Hasher.hex(titleKey + "|" + String(season)).prefix(24)) }
    static func pair(_ v: Any?) -> (Int64, Int64)? {
        guard let a = v as? [Any], a.count == 2, let s = int64(a[0]), let e = int64(a[1]) else { return nil }
        return (s, e)
    }
    public enum Mark { case intro(Int64, Int64), credits(Int64), clear }
    /// Returns the new season record (shape shared with the TV: {titleKey, season, intro, introFrom, creditsLeft, creditsFrom, items}).
    public static func applyMark(_ rec: Record?, itemId: String, titleKey: String, season: Int, mark: Mark, durationMs dur: Int64) -> Record {
        var out: Record = ["titleKey": titleKey, "season": season]
        var items = rec?["items"] as? [String: Any] ?? [:]
        var intro = pair(rec?["intro"]), introFrom = rec?["introFrom"] as? String, creditsLeft = int64(rec?["creditsLeft"]), creditsFrom = rec?["creditsFrom"] as? String
        let old = items[itemId] as? [String: Any]
        var ownIntro = pair(old?["intro"]), ownCredits = int64(old?["credits"])
        switch mark {
        case let .intro(s, e): ownIntro = (s, e); intro = (s, e); introFrom = itemId
        case let .credits(s): ownCredits = s; if dur > 0 { creditsLeft = dur - s; creditsFrom = itemId }
        case .clear:
            ownIntro = nil; ownCredits = nil
            if introFrom == itemId { intro = nil; introFrom = nil }
            if creditsFrom == itemId { creditsLeft = nil; creditsFrom = nil }
        }
        if ownIntro != nil || ownCredits != nil {
            var own: [String: Any] = [:]
            own["intro"] = ownIntro.map { [$0.0, $0.1] as [Any] } ?? NSNull()
            own["credits"] = ownCredits.map { $0 as Any } ?? NSNull()
            items[itemId] = own
        } else { items.removeValue(forKey: itemId) }
        out["intro"] = intro.map { [$0.0, $0.1] as [Any] } ?? NSNull()
        out["introFrom"] = introFrom ?? NSNull()
        out["creditsLeft"] = creditsLeft.map { $0 as Any } ?? NSNull()
        out["creditsFrom"] = creditsFrom ?? NSNull()
        out["items"] = items
        return out
    }

    public static func resolve(itemId: String, marks: Record?, chapters: [Chapter], aniskip: [AniskipItem]?, durationMs dur: Int64) -> Times {
        let own = (marks?["items"] as? [String: Any])?[itemId] as? [String: Any]
        let ch = fromChapters(chapters, durationMs: dur), asx = fromAniskip(aniskip ?? [], durationMs: dur)
        var t = Times()
        if let i = pair(own?["intro"]) { t.intro = Intro(start: i.0, end: i.1, source: "mark") }
        else if let i = ch.intro { t.intro = Intro(start: i.0, end: i.1, source: "chapters") }
        else if let i = asx.intro { t.intro = Intro(start: i.0, end: i.1, source: "aniskip") }
        else if let i = pair(marks?["intro"]), dur == 0 || i.1 < dur / 2 { t.intro = Intro(start: i.0, end: i.1, source: "season") }
        if let c = int64(own?["credits"]) { t.credits = Credits(start: c, source: "mark") }
        else if let c = ch.credits { t.credits = Credits(start: c, source: "chapters") }
        else if let c = asx.credits { t.credits = Credits(start: c, source: "aniskip") }
        else if let left = int64(marks?["creditsLeft"]), dur > 0, dur - left > dur / 2 { t.credits = Credits(start: dur - left, source: "season") }
        return t
    }
    /// True while "Sari peste intro" should show (not in the last second of the intro).
    public static func inIntro(_ t: Times?, _ ms: Int64) -> Bool {
        guard let i = t?.intro else { return false }
        return ms >= i.start && ms < i.end - 1000
    }
    /// When the next-episode card shows: at the end credits, else 20 s before the end.
    public static func upNextAt(_ t: Times?, durationMs dur: Int64) -> Int64? {
        guard dur >= 120_000 else { return nil }
        if let c = t?.credits, c.start > dur / 2, c.start < dur - 3000 { return c.start }
        return dur - fallbackUpNext
    }
}
