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
    public static let videoExtensions = ["mkv", "mp4", "m4v", "mov", "avi", "webm", "ts", "m2ts", "mts", "mpg", "mpeg", "vob", "wmv", "flv", "3gp", "ogm", "divx", "rmvb"]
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
    static func isYear(_ raw: String) -> Bool { raw.count == 4 && (raw.hasPrefix("19") || raw.hasPrefix("20")) }

    /// Episode number of a name without a season (see episodeNumber in naming.js).
    struct EpisodeNumber { var title: String, n: Int, raw: String, how: String, rest: String }
    static func episodeNumber(_ name: String, _ dirs: [String]) -> EpisodeNumber? {
        let s = replace(junk, name, ""), ns = s as NSString
        func g(_ m: NSTextCheckingResult, _ i: Int) -> String? { let r = m.range(at: i); return r.location == NSNotFound ? nil : ns.substring(with: r) }
        func rest(_ m: NSTextCheckingResult) -> String { ns.substring(from: m.range.location + m.range.length) }
        func named(_ m: NSTextCheckingResult, _ num: Int, _ how: String) -> EpisodeNumber {
            var t = tidy(g(m, 1) ?? ""), h = how
            if generic(t) { t = showFromDirs(dirs); h = "mark" }
            let raw = g(m, num) ?? "0"
            return EpisodeNumber(title: t, n: Int(raw) ?? 0, raw: raw, how: h, rest: rest(m))
        }
        // " - 05" at the end of the name wins over a number inside the title ("Mob Psycho 100 - 05", "Overlord 2 - 05")
        if let m = matchRange(#"^(.*?[^\s._-])[\s._]+-[\s._]+(?:(?:ep|episode|e|#)\s*\.?\s*)?([0-9]{1,4})(?:v[0-9])?(?:[\s._]+(?:end|final))?(?=[\s._]*$|\s*[\[(]|[\s._]+-[\s._])"#, s) {
            let before = match(#"(?:^|[\s._])([0-9]{1,4})$"#, g(m, 1) ?? "")?[1]   // "Naruto 12 - 13" is a file with two episodes, not "Naruto 12"
            let b = before.flatMap { Int($0) } ?? -1, range = before != nil && Int(g(m, 2) ?? "") == b + 1 && (before!.hasPrefix("0") || b >= 10)
            if !range { return named(m, 2, "dash") }
        }
        if let m = matchRange(#"^[\s._]*(?:(?:ep|episode|episodul|e|#)[\s._]*([0-9]{1,4})(?=v[0-9]|$|[\s._\-\[(])|([0-9]{1,4})(?:v[0-9])?(?=[\s._]*$|[\s._]+-|\.\s|\s*[\[(])|(0[0-9]{1,3})(?:v[0-9])?(?=[\s._]))"#, s) {
            let marked = g(m, 1), raw = marked ?? g(m, 2) ?? g(m, 3) ?? "0", folder = showFromDirs(dirs)
            if !folder.isEmpty && (marked != nil || showKey(folder) != raw) { return EpisodeNumber(title: folder, n: Int(raw) ?? 0, raw: raw, how: "lead", rest: rest(m)) }   // "86/86.mkv" is not episode 86
        }
        guard let m = matchRange(#"^(.*?)(?:\s+-\s+|[\s._]+(ep|episode|e|#)\s*\.?\s*|[\s._]+)([0-9]{1,4})(?:v[0-9])?(?=$|[\s._\-\[(])"#, s),
              !tidy(g(m, 1) ?? "").isEmpty || !dirs.isEmpty else { return nil }
        return named(m, 3, g(m, 2) != nil ? "mark" : "bare")
    }
    /// Leading "[Group]" and the name without tags; "[01] Title" is an episode number, not a group.
    static func untag(_ name: String) -> (group: String?, base: String, clean: String) {
        var base = name, group: String? = nil
        if let gm = match(#"^\s*\[([^\]]+)\]\s*"#, base), let whole = gm[0], let inner = gm[1] {
            base = (base as NSString).substring(from: (whole as NSString).length)
            if match("^[0-9]{1,3}$", inner) != nil { base = inner + " - " + base } else { group = inner }
        }
        var s = base
        if group != nil, let m = matchRange(#"\[(?!480|576|720)([0-9]{1,3})(?:v[0-9])?(?:\s*end)?\]"#, s) {   // "[Group] Show [05][1080p]"
            s = (s as NSString).replacingCharacters(in: m.range, with: " - " + (s as NSString).substring(with: m.range(at: 1)) + " ")
        }
        s = replace(#"\[[^\]]*\]"#, s, " ")
        return (group, base, replace(#"\((?!(19|20)\d\d\))[^)]*\)"#, s, " "))
    }
    /// Files outside Anime/, Seriale/ and Filme/ whose names have only an episode number ("Frieren - 01.mkv", "01.mkv"):
    /// films one by one, a series together with their neighbours (see findSeries in naming.js).
    public static func findSeries(_ paths: [String]) -> [String: String] {
        struct Found { var nums = Set<Int>(), lowest = Int.max, padded = 0, two = false, sure = false, lead = false, titled = 0, dirs = [String](), paths = [String]() }
        var sets = [String: Found](), out = [String: String]()
        for path in paths {
            let norm = path.replacingOccurrences(of: "\\", with: "/")
            guard categoryHint(norm) == nil, parse(norm).kind == "movie" else { continue }
            let comps = norm.components(separatedBy: "/"), dirs = Array(comps.dropLast()), u = untag(stripExt(comps.last ?? ""))
            guard u.group == nil, let e = episodeNumber(u.clean, dirs), !e.title.isEmpty, isEpisode(e) else { continue }
            let k = dirs.joined(separator: "/") + "|" + showKey(e.title)
            var f = sets[k] ?? Found()
            f.dirs = dirs; f.paths.append(path)
            if f.nums.insert(e.n).inserted, e.raw.hasPrefix("0") { f.padded += 1 }
            f.lowest = min(f.lowest, e.n)
            if e.raw.count == 2 && e.raw.hasPrefix("0") { f.two = true }   // "01", not "007"
            if e.how == "mark" || e.how == "dash" && e.raw.count > 1 { f.sure = true }
            if e.how == "lead" { f.lead = true }
            if match(#"[a-z\u0370-\u1fff\u2070-\uffff]"#, e.rest) != nil { f.titled += 1 }
            sets[k] = f
        }
        for f in sets.values {
            let release = f.dirs.contains { match(#"^\s*\[[^\]]+\]\s*[^\s\[]"#, $0) != nil }
            let count = f.nums.count, ok: Bool
            if release || seasonFromDirs(f.dirs) != nil { ok = count > 1 || f.two || f.sure }
            else if f.titled * 2 > f.paths.count { ok = count >= 6 && (f.sure || f.two || f.lead) }   // "01 - Iron Man", "02 - Hulk": rather films
            else { ok = count > 1 && (f.sure || f.two || f.padded > 1) || count > 2 && f.lead && f.lowest <= 3 || count >= 10 }   // "Toy Story 2" and "Toy Story 3" stay films
            if ok { for p in f.paths { out[p] = release ? "anime" : "show" } }
        }
        return out
    }
    /// Not a year, and no year after it ("Rocky 2 (1979)" is a film).
    static func isEpisode(_ e: EpisodeNumber) -> Bool { !isYear(e.raw) && match(#"(^|[\s._(\[-])(19|20)[0-9][0-9](?=$|[\s._)\]-])"#, e.rest) == nil }

    /// `series`: what findSeries said about this file, if anything.
    public static func parse(_ path: String, series: String? = nil) -> ParsedName {
        let norm = path.replacingOccurrences(of: "\\", with: "/")
        let comps = norm.components(separatedBy: "/")
        let file = comps.last ?? "", parentDirs = Array(comps.dropLast())
        let hint = categoryHint(norm), (group, base, clean) = untag(stripExt(file))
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
        if isAnimeLike || hint == "show" || series != nil, let e = episodeNumber(clean, parentDirs),
           isAnimeLike || (series != nil ? isEpisode(e) : !isYear(e.raw)) {
            let sd = seasonFromDirs(parentDirs), show = group == nil && (hint == "show" || hint == nil && series == "show")
            if show, let sd { return finish(ParsedName(kind: "show", title: e.title, season: sd, episodes: [e.n])) }
            return finish(ParsedName(kind: show ? "show" : "anime", title: e.title, season: sd, absolute: e.n, group: group))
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
        let k = replace("[^a-z0-9]+", s, " ").trimmingCharacters(in: .whitespaces).replacingOccurrences(of: " ", with: "-")
        // a title in another script leaves nothing (or only its number) here: without this all such titles were one title
        if match("[a-z]", k) != nil || !s.utf16.contains(where: { $0 >= 0x370 && !(0x2000...0x206f).contains($0) }) { return k }
        return "u" + title.lowercased().precomposedStringWithCanonicalMapping.utf16.prefix(60).map { "-" + String($0, radix: 16) }.joined()
    }
}
