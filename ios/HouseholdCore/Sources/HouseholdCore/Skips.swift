import Foundation

/// Recap, intro and end-credits times for an episode: the "Sari peste rezumat" / "Sari peste intro" buttons and the
/// next-episode countdown. Same rules as /core/src/skips.js (the TV app), so answers saved on the stick by one device
/// are read the same way by every other device. Sources, best first: a mark made on this very file, chapters in
/// the file, AniSkip (anime), TheIntroDB and IntroDB (series, by IMDb id) — both looked up in the background per
/// title — and a mark made on another episode of the season. All times in milliseconds.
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
        /// "Previously on…": same shape as the intro (start, end, source).
        public var recap: Intro?
        public init(intro: Intro? = nil, credits: Credits? = nil, recap: Intro? = nil) { self.intro = intro; self.credits = credits; self.recap = recap }
    }
    /// One AniSkip submission: type "op", "ed" or "recap", start, end and the episode length it was made for (0 = unknown).
    public struct AniskipItem: Equatable, Sendable { public var type: String, start: Int64, end: Int64, length: Int64 }

    public static let countdownSeconds = 10
    static let maxIntro: Int64 = 240_000, minIntro: Int64 = 8_000, fallbackUpNext: Int64 = 20_000, lengthTolerance: Int64 = 90_000
    static let retryEmpty: Int64 = 14 * 86_400_000
    static let minRecap: Int64 = 5_000, maxRecap: Int64 = 360_000, maxDbCredits: Int64 = 600_000
    /// Per AniSkip episode: 2 = recaps asked too (episodes saved before that are asked again, one by one).
    static let aniskipV: Int64 = 2
    static let segsV: Int64 = 1, creditsEndSlack: Int64 = 20_000, creditsAgree: Int64 = 5_000

    /// The TV's RECAP_RE (core/src/skips.js), letters other than a–z count as a word boundary there too.
    static let recapRE = try! NSRegularExpression(pattern: "(^|[^a-z])(recap|recaps|recapitulation|previously|story so far|last time on|rezumat|anterior [iî]n|anterior pe|r[eé]cap|r[eé]capitulatif|r[eé]sum[eé] de l'[eé]pisode|r[ée]sum[ée] des [eé]pisodes|zusammenfassung|was bisher geschah|riassunto|resumen|anteriormente)([^a-z]|$)", options: [.caseInsensitive])
    static func isRecapName(_ s: String) -> Bool { recapRE.firstMatch(in: s, range: NSRange(s.startIndex..., in: s)) != nil }
    /// A recap starts in the first third of the episode and lasts 5 s to 6 min.
    static func recapOk(_ s: Int64, _ e: Int64, _ dur: Int64) -> Bool { s >= 0 && e - s >= minRecap && e - s <= maxRecap && (dur == 0 || s < dur / 3) }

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

    public static func fromChapters(_ chapters: [Chapter], durationMs dur: Int64) -> (intro: (Int64, Int64)?, credits: Int64?, recap: (Int64, Int64)?) {
        var intro: (Int64, Int64)? = nil, credits: Int64? = nil, recap: (Int64, Int64)? = nil
        let ch = chapters.sorted { $0.start < $1.start }
        for (i, c) in ch.enumerated() {
            let end = c.end ?? (i + 1 < ch.count ? ch[i + 1].start : dur)
            if recap == nil, isRecapName(c.name), !isIntroName(c.name) {
                if recapOk(c.start, end, dur) { recap = (c.start, end) }
                continue
            }
            if intro == nil, isIntroName(c.name) {
                let len = end - c.start
                if len >= minIntro, len <= maxIntro, dur == 0 || c.start < dur / 2 { intro = (c.start, end); continue }
            }
            if credits == nil, isCreditsName(c.name), !isIntroName(c.name), dur == 0 || c.start > dur / 2 { credits = c.start }
        }
        if credits == nil, dur > 0, let pv = ch.first(where: { isPreviewName($0.name) && Double($0.start) > Double(dur) * 0.75 }) { credits = pv.start }
        return (intro, credits, recap)
    }

    // MARK: AniSkip
    public static func aniskipURL(malId: Int, episode: Int) -> URL {
        URL(string: "https://api.aniskip.com/v2/skip-times/\(malId)/\(episode)?types=op&types=ed&types=mixed-op&types=mixed-ed&types=recap&episodeLength=0")!
    }
    static func num(_ v: Any?) -> Double? { (v as? NSNumber)?.doubleValue ?? (v as? Double) ?? (v as? Int).map(Double.init) }
    public static func parseAniskip(_ json: Any?) -> [AniskipItem] {
        guard let o = json as? [String: Any], let results = o["results"] as? [[String: Any]] else { return [] }
        return results.compactMap { r in
            let t = ((r["skipType"] ?? r["skip_type"]) as? String ?? "").replacingOccurrences(of: "mixed-", with: "")
            let iv = r["interval"] as? [String: Any] ?? [:]
            guard t == "op" || t == "ed" || t == "recap", let s = num(iv["startTime"] ?? iv["start_time"]), let e = num(iv["endTime"] ?? iv["end_time"]), e > s else { return nil }
            let len = num(r["episodeLength"] ?? r["episode_length"]) ?? 0
            // AniSkip is a public database: a value too big for the clock must not stop the app
            guard let st = Num.ms(fromSeconds: s), let en = Num.ms(fromSeconds: e) else { return nil }
            return AniskipItem(type: t, start: st, end: en, length: Num.ms(fromSeconds: len) ?? 0)
        }
    }
    /// The submission made for the cut closest to this file; ones made for a much longer or shorter cut are dropped.
    public static func fromAniskip(_ list: [AniskipItem], durationMs dur: Int64) -> (intro: (Int64, Int64)?, credits: Int64?, recap: (Int64, Int64)?) {
        func best(_ type: String) -> AniskipItem? {
            var c = list.filter { $0.type == type }
            if dur > 0 {
                func gap(_ x: AniskipItem) -> Int64 { x.length > 0 ? abs(x.length - dur) : lengthTolerance }
                c = c.filter { $0.length == 0 || abs($0.length - dur) <= lengthTolerance }.sorted { gap($0) < gap($1) }
            }
            return c.first
        }
        var intro: (Int64, Int64)? = nil, credits: Int64? = nil, recap: (Int64, Int64)? = nil
        if let op = best("op"), op.end - op.start <= maxIntro { intro = (op.start, op.end) }
        if let rc = best("recap"), recapOk(rc.start, rc.end, dur) { recap = (rc.start, rc.end) }
        if let ed = best("ed"), dur == 0 || ed.start > dur / 2 { credits = ed.start }
        return (intro, credits, recap)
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
            guard let x = eps[String(n)] as? [String: Any], let r = x["r"] as? [Any] else { return true }
            if (int64(x["v"]) ?? 0) < aniskipV { return true }   // saved before recaps were asked
            return r.isEmpty && now - (int64(x["at"]) ?? 0) > retryEmpty
        }
    }
    public static func mergeAniskip(_ rec: Record?, titleKey: String, malId: Int, found: [Int: [AniskipItem]], now: Int64) -> Record {
        var eps = (rec.flatMap { int64($0["malId"]) == Int64(malId) ? $0["eps"] as? [String: Any] : nil }) ?? [:]
        for (n, list) in found { eps[String(n)] = ["r": list.map { [$0.type, $0.start, $0.end, $0.length] as [Any] }, "at": now, "v": aniskipV] as [String: Any] }
        return ["titleKey": titleKey, "malId": malId, "eps": eps]
    }
    /// Two copies of a per-title record (this device's and the stick's): every episode from both, the newer kind of
    /// answer, then the newer one. idField: "malId" or "imdbId"; another id on the stick wins as a whole.
    public static func joinRecords(_ local: Record?, _ remote: Record?, idField: String) -> Record? {
        guard let remote, let reps = remote["eps"] as? [String: Any] else { return local ?? remote }
        guard let local, let leps = local["eps"] as? [String: Any], sameId(local[idField], remote[idField]) else { return remote }
        var out = remote, eps = leps
        for (k, b) in reps {
            guard let bb = b as? [String: Any] else { continue }
            let a = eps[k] as? [String: Any], av = int64(a?["v"]) ?? 0, bv = int64(bb["v"]) ?? 0
            if a == nil || bv > av || (bv == av && (int64(bb["at"]) ?? 0) > (int64(a?["at"]) ?? 0)) { eps[k] = bb }
        }
        out["eps"] = eps
        return out
    }
    static func sameId(_ a: Any?, _ b: Any?) -> Bool {
        if let x = a as? String, let y = b as? String { return x == y }
        if let x = int64(a), let y = int64(b) { return x == y }
        return a == nil && b == nil
    }

    // MARK: TheIntroDB and IntroDB (TV series, by IMDb id)
    /// One series database answer: type "intro" | "recap" | "credits", start, end (nil = to the end, credits only),
    /// fromStart (TheIntroDB's "from the beginning"), side "t" (TheIntroDB) | "i" (IntroDB) | nil.
    public struct SegItem: Equatable, Sendable {
        public var type: String, start: Int64, end: Int64?, fromStart: Bool = false, side: String? = nil
        public init(type: String, start: Int64, end: Int64?, fromStart: Bool = false, side: String? = nil) {
            self.type = type; self.start = start; self.end = end; self.fromStart = fromStart; self.side = side
        }
    }
    public static func imdbOk(_ id: String?) -> Bool { id.map { $0.range(of: "^tt[0-9]{7,10}$", options: .regularExpression) != nil } ?? false }
    /// TheIntroDB first, IntroDB second.
    public static func segURLs(imdbId: String, season: Int, episode: Int) -> [URL] {
        let q = "imdb_id=\(imdbId)&season=\(season)&episode=\(episode)"
        return [URL(string: "https://api.theintrodb.org/v4/media?" + q)!, URL(string: "https://api.introdb.app/segments?" + q)!]
    }
    /// A number from a JSON answer as a Double (NSNumber, Int, Double), nil for anything else (true/false included).
    static func dbl(_ v: Any?) -> Double? {
        guard let v, !(v is NSNull), !RecordCodec.isBool(v) else { return nil }
        if let i = v as? Int { return Double(i) }
        if let d = v as? Double { return d }
        if let n = v as? NSNumber { return n.doubleValue }
        return nil
    }
    static func msOrNil(_ v: Any?) -> Int64? {
        guard let d = dbl(v), d.isFinite, d >= 0, d < 1e13 else { return nil }
        return Int64(d.rounded())
    }
    /// {intro: [{start_ms, end_ms}], recap: [...], credits: [...]}; null start = from the beginning, null end = to the end.
    public static func parseTheIntroDb(_ json: Any?) -> [SegItem] {
        guard let o = json as? [String: Any] else { return [] }
        var out = [SegItem]()
        for t in ["intro", "recap", "credits"] {
            for r in (o[t] as? [Any] ?? []) {
                guard let r = r as? [String: Any] else { continue }
                let fromStart = r["start_ms"] == nil || r["start_ms"] is NSNull
                let s = fromStart ? 0 : msOrNil(r["start_ms"]), e = msOrNil(r["end_ms"])
                guard let st = s else { continue }
                if let en = e, en <= st { continue }
                if e == nil && t != "credits" { continue }
                out.append(SegItem(type: t, start: st, end: e, fromStart: fromStart))
            }
        }
        return out
    }
    /// {intro|recap|outro: {start_ms, end_ms} | null} (outro = credits).
    public static func parseIntroDb(_ json: Any?) -> [SegItem] {
        guard let o = json as? [String: Any] else { return [] }
        var out = [SegItem]()
        for (k, t) in [("intro", "intro"), ("recap", "recap"), ("outro", "credits")] {
            guard let r = o[k] as? [String: Any] else { continue }
            var s = msOrNil(r["start_ms"]), e = msOrNil(r["end_ms"])
            if s == nil, let x = dbl(r["start_sec"]) { s = msOrNil(x * 1000) }
            if e == nil, let x = dbl(r["end_sec"]) { e = msOrNil(x * 1000) }
            guard let st = s else { continue }
            if let en = e, en <= st { continue }
            if e == nil && t != "credits" { continue }
            out.append(SegItem(type: t, start: st, end: e))
        }
        return out
    }
    /// Checked harder than AniSkip (they do not say which cut they timed): an intro in the first half, a recap in the
    /// first third; credits only when they end within 20 s of this file's end, or, without an end, when both databases
    /// agree within 5 s; the latest such time wins.
    public static func fromSegDb(_ list: [SegItem], durationMs dur: Int64) -> (intro: (Int64, Int64)?, credits: Int64?, recap: (Int64, Int64)?) {
        var intro: (Int64, Int64)? = nil, recap: (Int64, Int64)? = nil, credits: Int64? = nil, introReal = false
        var open = [(Int64, String)]()
        for x in list {
            let s = x.start
            if dur > 0 && s >= dur { continue }
            if x.type == "intro", let e = x.end, e - s >= minIntro, e - s <= maxIntro, dur == 0 || s < dur / 2 {
                if intro == nil || (!introReal && !x.fromStart) { intro = (s, e); introReal = !x.fromStart }   // a real start beats "from the beginning"
            } else if x.type == "recap", recap == nil, let e = x.end, recapOk(s, e, dur) { recap = (s, e) }
            else if x.type == "credits", dur > 0, Double(s) >= Double(dur) * 0.75, dur - s <= maxDbCredits {
                if let e = x.end { if abs(e - dur) <= creditsEndSlack, credits == nil || s > credits! { credits = s } }
                else { open.append((s, x.side ?? "")) }
            }
        }
        for (i, a) in open.enumerated() {   // no end: only when the other database says the same
            for (j, b) in open.enumerated() where i != j && a.1 != b.1 && abs(a.0 - b.0) <= creditsAgree {
                let t = max(a.0, b.0); if credits == nil || t > credits! { credits = t }
            }
        }
        return (intro, credits, recap)
    }
    /// "s2e5" for a normal episode file; nil for anime numbered only by absolute episode, films, specials and odd names.
    public static func segEpisode(_ p: ParsedName) -> String? {
        guard let e = p.episodes?.first, p.absolute == nil else { return nil }
        let s = p.season ?? 1
        return s >= 1 && s < 200 && e > 0 && e < 5000 ? "s\(s)e\(e)" : nil
    }
    public static func segsKey(_ titleKey: String) -> String { "g" + String(SHA256Hasher.hex(titleKey).prefix(24)) }
    /// Episodes still to ask: [(key "s2e5", ask "ti" | "t" | "i")]; each database is kept apart per episode.
    public static func segsTodo(_ rec: Record?, imdbId: String, keys: [String?], now: Int64) -> [(key: String, ask: String)] {
        let eps = (rec.flatMap { ($0["imdbId"] as? String) == imdbId ? $0["eps"] as? [String: Any] : nil }) ?? [:]
        var seen = Set<String>(), out = [(key: String, ask: String)]()
        for k in keys {
            guard let k, seen.insert(k).inserted else { continue }
            let x = eps[k] as? [String: Any] ?? [:]
            var ask = ""
            for side in ["t", "i"] {
                let y = x[side] as? [String: Any]
                if let r = y?["r"] as? [Any] { if r.isEmpty && now - (int64(y?["at"]) ?? 0) > retryEmpty { ask += side } } else { ask += side }
            }
            if !ask.isEmpty { out.append((k, ask)) }
        }
        return out
    }
    static func segArray(_ l: [SegItem]) -> [Any] {
        l.map { x -> [Any] in
            var a: [Any] = [x.type, x.start, x.end.map { $0 as Any } ?? NSNull()]
            if x.fromStart { a.append("from-start") }
            return a
        }
    }
    /// found: ["s2e5": (t: list?, i: list?)] (a side is nil when that database did not answer).
    public static func mergeSegs(_ rec: Record?, titleKey: String, imdbId: String, found: [String: (t: [SegItem]?, i: [SegItem]?)], now: Int64) -> Record {
        var eps = (rec.flatMap { ($0["imdbId"] as? String) == imdbId ? $0["eps"] as? [String: Any] : nil }) ?? [:]
        for (k, f) in found {
            let o = eps[k] as? [String: Any] ?? [:]
            var x: [String: Any] = [:]
            if let t = f.t { x["t"] = ["r": segArray(t), "at": now] as [String: Any] } else if let ot = o["t"] { x["t"] = ot }
            if let i = f.i { x["i"] = ["r": segArray(i), "at": now] as [String: Any] } else if let oi = o["i"] { x["i"] = oi }
            x["v"] = segsV; x["at"] = now
            eps[k] = x
        }
        return ["titleKey": titleKey, "imdbId": imdbId, "eps": eps]
    }
    /// The list resolve() takes for one episode of a "segs" record, TheIntroDB first, each item with its side.
    public static func segsList(_ rec: Record?, imdbId: String, key: String) -> [SegItem]? {
        guard let rec, (rec["imdbId"] as? String) == imdbId, let ep = (rec["eps"] as? [String: Any])?[key] as? [String: Any] else { return nil }
        var out = [SegItem]()
        for side in ["t", "i"] {
            for a in ((ep[side] as? [String: Any])?["r"] as? [Any] ?? []) {
                guard let a = a as? [Any], a.count >= 3, let t = a[0] as? String, let s = int64(a[1]) else { continue }
                out.append(SegItem(type: t, start: s, end: int64(a[2]), fromStart: a.count > 3 && (a[3] as? String) == "from-start", side: side))
            }
        }
        return out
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

    public static func resolve(itemId: String, marks: Record?, chapters: [Chapter], aniskip: [AniskipItem]?, segs: [SegItem]? = nil, durationMs dur: Int64) -> Times {
        let own = (marks?["items"] as? [String: Any])?[itemId] as? [String: Any]
        let ch = fromChapters(chapters, durationMs: dur), asx = fromAniskip(aniskip ?? [], durationMs: dur), db = fromSegDb(segs ?? [], durationMs: dur)
        var t = Times()
        if let i = pair(own?["intro"]) { t.intro = Intro(start: i.0, end: i.1, source: "mark") }
        else if let i = ch.intro { t.intro = Intro(start: i.0, end: i.1, source: "chapters") }
        else if let i = asx.intro { t.intro = Intro(start: i.0, end: i.1, source: "aniskip") }
        else if let i = db.intro { t.intro = Intro(start: i.0, end: i.1, source: "db") }
        else if let i = pair(marks?["intro"]), dur == 0 || i.1 < dur / 2 { t.intro = Intro(start: i.0, end: i.1, source: "season") }
        if let c = int64(own?["credits"]) { t.credits = Credits(start: c, source: "mark") }
        else if let c = ch.credits { t.credits = Credits(start: c, source: "chapters") }
        else if let c = asx.credits { t.credits = Credits(start: c, source: "aniskip") }
        else if let c = db.credits { t.credits = Credits(start: c, source: "db") }
        else if let left = int64(marks?["creditsLeft"]), dur > 0, dur - left > dur / 2 { t.credits = Credits(start: dur - left, source: "season") }
        if let rc = ch.recap ?? asx.recap ?? db.recap {
            var r: Intro? = Intro(start: rc.0, end: rc.1, source: ch.recap != nil ? "chapters" : asx.recap != nil ? "aniskip" : "db")
            if let i = t.intro, let x = r, x.start < i.start, x.end > i.start {
                // a recap that runs into the intro ends where the intro starts (when that cuts away more than half of
                // it, the two come from sources that disagree: the intro is kept alone)
                if i.start - x.start < (x.end - x.start) / 2 { r = nil } else { r?.end = i.start }
            } else if let i = t.intro, let x = r, x.start >= i.start, x.start - i.start <= 2000, x.end < i.end - minIntro {
                t.intro?.start = x.end   // "Previously on…" then the titles, timed as one intro from the beginning
            }
            if let i = t.intro, let x = r, x.start >= i.start, x.start < i.end { r = nil }   // inside the intro: not a recap
            if let x = r, x.end - x.start < minRecap { r = nil }
            t.recap = r
        }
        return t
    }
    /// True while "Sari peste rezumat" should show (not in the last second of the recap).
    public static func inRecap(_ t: Times?, _ ms: Int64) -> Bool {
        guard let r = t?.recap else { return false }
        return ms >= r.start && ms < r.end - 1000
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
