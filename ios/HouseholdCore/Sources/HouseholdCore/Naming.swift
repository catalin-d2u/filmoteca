import Foundation

/// Release-name parsing; a line-by-line port of core/src/naming.js. Both pass core/vectors/naming.json.
public struct ParsedName: Equatable, Hashable, Codable, Sendable {
    public var kind: String
    public var title: String
    public var year: Int?
    public var season: Int?
    public var episodes: [Int]?
    public var absolute: Int?
    public var episodeTitle: String?
    public var group: String?
    public var edition: String?
    public var unmatched: Bool?
}

public enum Naming {
    public static let videoExtensions = ["mkv", "mp4", "m4v", "mov", "avi", "webm", "ts", "m2ts", "mts", "mpg", "mpeg", "vob", "wmv", "flv", "3gp"]
    static let junk = #"\b(2160p|1080p|1080i|720p|576p|480p|4k|uhd|hdr10\+?|hdr|dv|dovi|dolby[ .]?vision|sdr|bluray|blu-ray|bdrip|brrip|bdremux|remux|web[ .-]?dl|webrip|web|hdtv|dvdrip|dvd|hdrip|x264|x265|h[ .]?264|h[ .]?265|hevc|avc|av1|vp9|xvid|divx|10bit|8bit|aac(2[ .]0|5[ .]1)?|ac3|eac3|e-ac-3|ddp?5[ .]1|ddp|dts(-hd)?|truehd|atmos|flac|opus|mp3|proper|repack|extended|unrated|remastered|internal|multi|dual[ .-]?audio|subbed|dubbed|nf|amzn|dsnp|hmax|atvp|imax)\b.*$"#

    /// Compiled once per pattern: building a dozen expressions for every file made a big library slow to load.
    /// (NSRegularExpression is immutable and safe to share between threads.)
    private static let cacheLock = NSLock()
    private static var cache = [String: NSRegularExpression]()
    static func re(_ p: String, _ ci: Bool = true) -> NSRegularExpression {
        let k = (ci ? "i" : "c") + p
        cacheLock.lock(); defer { cacheLock.unlock() }
        if let r = cache[k] { return r }
        let r = try! NSRegularExpression(pattern: p, options: ci ? [.caseInsensitive] : [])
        cache[k] = r
        return r
    }
    static func match(_ p: String, _ s: String, ci: Bool = true) -> [String?]? {
        let ns = s as NSString
        guard let m = re(p, ci).firstMatch(in: s, range: NSRange(location: 0, length: ns.length)) else { return nil }
        return (0..<m.numberOfRanges).map { i in let r = m.range(at: i); return r.location == NSNotFound ? nil : ns.substring(with: r) }
    }
    static func matchRange(_ p: String, _ s: String, ci: Bool = true) -> NSTextCheckingResult? {
        re(p, ci).firstMatch(in: s, range: NSRange(location: 0, length: (s as NSString).length))
    }
    static func replace(_ p: String, _ s: String, _ with: String, ci: Bool = true) -> String {
        re(p, ci).stringByReplacingMatches(in: s, range: NSRange(location: 0, length: (s as NSString).length), withTemplate: with)
    }

    public static func ext(_ name: String) -> String { match(#"\.([A-Za-z0-9]{1,5})$"#, name)?[1]?.lowercased() ?? "" }
    public static func isVideo(_ name: String) -> Bool { videoExtensions.contains(ext(name)) }
    public static func stripExt(_ name: String) -> String { replace(#"\.[A-Za-z0-9]{1,5}$"#, name, "") }
    static func tidy(_ s: String) -> String {
        var t = replace(#"[._]+"#, s, " ")
        t = replace(#"\s*[-–]\s*$"#, t, "")
        t = replace(#"\s{2,}"#, t, " ")
        t = replace(#"^[\s\-–]+|[\s\-–]+$"#, t, "")
        return t.trimmingCharacters(in: .whitespaces)
    }
    static func titleCase(_ s: String) -> String {
        guard !s.isEmpty, s == s.lowercased() else { return s }
        var out = "", prevWord = false
        for ch in s { let isWord = ch.isASCII && (ch.isLetter || ch.isNumber || ch == "_"); out.append(!prevWord && ch.isASCII && ch.isLowercase ? Character(ch.uppercased()) : ch); prevWord = isWord }
        return out
    }
    public static func categoryHint(_ path: String) -> String? {
        let parts = path.replacingOccurrences(of: "\\", with: "/").lowercased().components(separatedBy: "/")
        for p in parts.dropLast() {
            if match("^(anime|animeuri)$", p) != nil { return "anime" }
            if match("^(tv|tv ?shows|shows|series|seriale)$", p) != nil { return "show" }
            if match("^(movies|films|filme)$", p) != nil { return "movie" }
        }
        return nil
    }
    public static func parse(_ path: String) -> ParsedName {
        let norm = path.replacingOccurrences(of: "\\", with: "/")
        let comps = norm.components(separatedBy: "/")
        let file = comps.last ?? "", parentDirs = Array(comps.dropLast())
        var base = stripExt(file)
        let hint = categoryHint(norm)
        var group: String? = nil
        if let gm = match(#"^\s*\[([^\]]+)\]\s*"#, base), let whole = gm[0] { group = gm[1]; base = String(base.dropFirst(whole.count)) }
        var clean = replace(#"\[[^\]]*\]"#, base, " ")
        clean = replace(#"\((?!(19|20)\d\d\))[^)]*\)"#, clean, " ")
        let ns = clean as NSString

        if let m = matchRange(#"(^|[\s._\-\[(])s(\d{1,2})[\s._-]?e(\d{1,4})((?:[\s._]?(?:-[\s._]?e?|e)\d{1,4})*)(?![0-9pi])"#, clean) {
            func g(_ i: Int) -> String { let r = m.range(at: i); return r.location == NSNotFound ? "" : ns.substring(with: r) }
            let season = Int(g(2))!, first = Int(g(3))!
            var eps = [first]
            let rest = g(4)
            for em in re(#"-?\s*e?(\d{1,4})"#).matches(in: rest, range: NSRange(location: 0, length: (rest as NSString).length)) {
                let n = Int((rest as NSString).substring(with: em.range(at: 1)))!
                if n > eps.last! && n - first < 20 { eps.append(n) }
            }
            if eps.count == 2 && rest.contains("-") { eps = Array(eps[0]...eps[1]) }
            let pre = ns.substring(to: m.range.location + m.range(at: 1).length)
            let post = ns.substring(from: m.range.location + m.range.length)
            let showTitle = tidy(pre).isEmpty ? showFromDirs(parentDirs) : tidy(pre)
            let epTitle = tidy(replace(junk, post, ""))
            return finish(ParsedName(kind: hint == "anime" ? "anime" : "show", title: showTitle, season: season, episodes: eps, episodeTitle: epTitle.isEmpty ? nil : epTitle, group: group))
        }
        if let m = matchRange(#"(^|[\s._-])(\d{1,2})x(\d{2,3})(?=$|[\s._-])"#, clean) {
            let pre = tidy(ns.substring(to: m.range.location + m.range(at: 1).length))
            return finish(ParsedName(kind: hint == "anime" ? "anime" : "show", title: pre.isEmpty ? showFromDirs(parentDirs) : pre,
                                     season: Int(ns.substring(with: m.range(at: 2))), episodes: [Int(ns.substring(with: m.range(at: 3)))!], group: group))
        }
        var ym: (String, Int)? = nil
        if let p = match(#"^(.*?)\s*\(((?:19|20)\d\d)\)"#, base), let t = p[1], let y = p[2] { ym = (t, Int(y)!) } else if let ly = lastYear(clean) { ym = ly }
        let isAnimeLike = group != nil || hint == "anime"
        if isAnimeLike || hint == "show" {
            let src = replace(junk, clean, "")
            if let m = match(#"^(.*?)(?:\s+-\s+|[\s._]+(?:ep|episode|e|#)\s*\.?\s*|[\s._]+)(\d{1,4})(?:v\d)?(?=$|[\s._\-\[(])"#, src),
               let num = m[2], (!tidy(m[1] ?? "").isEmpty || !parentDirs.isEmpty), !(num.count == 4 && (num.hasPrefix("19") || num.hasPrefix("20")) && !isAnimeLike) {
                var t0 = tidy(m[1] ?? "")
                if generic(t0) { t0 = showFromDirs(parentDirs) }
                let sd = seasonFromDirs(parentDirs)
                if hint == "show" && group == nil, let sd = sd { return finish(ParsedName(kind: "show", title: t0, season: sd, episodes: [Int(num)!])) }
                return finish(ParsedName(kind: hint == "show" && group == nil ? "show" : "anime", title: t0, season: sd, absolute: Int(num)!, group: group))
            }
        }
        if let (t, y) = ym, !tidy(t).isEmpty { return finish(ParsedName(kind: hint == "show" ? "show" : "movie", title: tidy(t), year: y, edition: edition(base))) }
        let t = tidy(replace(junk, clean, ""))
        return finish(ParsedName(kind: hint ?? "movie", title: t.isEmpty ? tidy(base) : t, edition: edition(base), unmatched: t.isEmpty ? true : nil))
    }
    static func lastYear(_ s: String) -> (String, Int)? {
        let ns = s as NSString; var best: (String, Int)? = nil
        for m in re(#"[\s._(\[-]+((?:19|20)\d\d)(?=[\s._)\]-]|$)"#).matches(in: s, range: NSRange(location: 0, length: ns.length)) where m.range.location > 0 {
            best = (ns.substring(to: m.range.location), Int(ns.substring(with: m.range(at: 1)))!)
        }
        return best
    }
    static func generic(_ t: String) -> Bool { t.isEmpty || match("^(episode|ep|e|part|chapter|capitolul|episodul)$", t) != nil }
    static func edition(_ s: String) -> String? {
        guard let m = match(#"(director'?s[ ._]cut|extended([ ._]edition)?|theatrical|unrated|remastered|imax|2160p|1080p|720p)"#, s), let e = m[1] else { return nil }
        return tidy(e).lowercased()
    }
    static func showFromDirs(_ dirs: [String]) -> String {
        for d in dirs.reversed() {
            if d.isEmpty || match(#"^(season|sezon(ul)?|s)\s*\d+$"#, d) != nil || categoryHint(d + "/x") != nil { continue }
            return tidy(replace(#"\b(19|20)\d\d\b.*$"#, replace(#"\[[^\]]*\]"#, d, " "), ""))
        }
        return ""
    }
    static func seasonFromDirs(_ dirs: [String]) -> Int? {
        guard let d = dirs.last, let m = match(#"^(?:season|sezon(?:ul)?|s)\s*(\d+)$"#, d), let n = m[1] else { return nil }
        return Int(n)
    }
    static func finish(_ r: ParsedName) -> ParsedName { var x = r; x.title = titleCase(r.title); return x }
    public static func showKey(_ title: String) -> String {
        let s = title.lowercased().folding(options: .diacriticInsensitive, locale: nil).replacingOccurrences(of: "&", with: "and")
        return replace("[^a-z0-9]+", s, " ").trimmingCharacters(in: .whitespaces).replacingOccurrences(of: " ", with: "-")
    }
}
