import Foundation

/// Years and IMDb ratings shown next to a title. Same rules as core/src/meta.js (yearsLabel, ratingText, ratingsStale,
/// ratingsScanner, ratingsRecord), so both apps show the same line and share one ratings record on the stick.
public enum TitleInfo {
    /// "2004–2012", "2021–prezent" or "2010": first and last year of a series, the year of a film.
    public static func yearsLabel(year: Int?, endYear: Int?, running: Bool?, fallbackYear: Int? = nil) -> String {
        guard let start = year ?? fallbackYear else { return "" }
        if running == true { return "\(start)–prezent" }
        if let e = endYear, e > start { return "\(start)–\(e)" }
        return String(start)
    }

    /// "8,2" for 8.24; "" when there is no rating.
    public static func ratingText(_ r: Double?) -> String {
        guard let r, r > 0 else { return "" }
        return String(format: "%.1f", (r * 10).rounded() / 10).replacingOccurrences(of: ".", with: ",")
    }
}

public struct ImdbRating: Equatable, Sendable {
    public let rating: Double
    public let votes: Int
    public init(rating: Double, votes: Int) { self.rating = rating; self.votes = votes }
}

/// IMDb publishes every title's rating in one file, free for personal, non-commercial use. The whole file is downloaded
/// (about 8 MB, once a week), so nothing about the library is sent to IMDb, and only the household's titles are kept, in
/// one shared record (collection "ratings", key "imdb") that every device reads.
public enum ImdbRatings {
    public static let url = URL(string: "https://datasets.imdbws.com/title.ratings.tsv.gz")!
    public static let notice = "Information courtesy of IMDb (https://www.imdb.com). Used with permission."
    public static let collection = "ratings", key = "imdb"
    static let maxAgeMs: Int64 = 7 * 86_400_000, newTitleMs: Int64 = 3_600_000

    /// "tt" and 7 to 10 digits.
    public static func isId(_ s: String?) -> Bool {
        guard let s, s.hasPrefix("tt") else { return false }
        let d = s.dropFirst(2)
        return (7...10).contains(d.count) && d.allSatisfy { $0.isASCII && $0.isNumber }
    }

    /// The valid ids, each once, in order.
    public static func ids(_ list: [String?]) -> [String] {
        var seen = Set<String>(), out = [String]()
        for case let id? in list where isId(id) && !seen.contains(id) { seen.insert(id); out.append(id) }
        return out
    }

    /// A new download is needed: none yet, older than a week, or titles found since then (after an hour).
    public static func stale(_ rec: RatingsRecord?, ids: [String], now: Int64) -> Bool {
        if ids.isEmpty { return false }
        guard let rec else { return true }
        let age = now - rec.fetchedAt
        if age > maxAgeMs || age < -86_400_000 { return true }
        return age > newTitleMs && ids.contains { rec.values.index(forKey: $0) == nil }
    }

    /// Reads title.ratings.tsv ("tt0000001\t5.7\t2100" lines) and keeps only the ids asked for; ids the file does not
    /// have answer nil. Works on the bytes: about 1.5 million lines, so no String per line.
    public static func scan(_ data: Data, ids: [String]) -> [String: ImdbRating?] {
        var want = [Int: String]()
        for id in ids where isId(id) { let d = id.dropFirst(2); want[Int(d)! &* 16 &+ d.count] = id }   // the digit count keeps tt0123456 and tt123456 apart
        var found = [String: ImdbRating]()
        data.withUnsafeBytes { (raw: UnsafeRawBufferPointer) in
            let b = raw.bindMemory(to: UInt8.self), n = b.count
            var i = 0
            while i < n {
                var j = i
                if j + 2 < n, b[j] == 0x74, b[j + 1] == 0x74 {   // "tt"
                    j += 2
                    var num = 0, cnt = 0
                    while j < n, cnt <= 10, b[j] >= 0x30, b[j] <= 0x39 { num = num &* 10 &+ Int(b[j] - 0x30); cnt += 1; j += 1 }
                    if j < n, b[j] == 0x09, let id = want[num &* 16 &+ cnt] {
                        j += 1
                        let r0 = j
                        while j < n, b[j] != 0x09, b[j] != 0x0A { j += 1 }
                        let rating = Double(String(decoding: UnsafeBufferPointer(rebasing: b[r0..<j]), as: UTF8.self))
                        var votes = 0
                        if j < n, b[j] == 0x09 { j += 1; while j < n, b[j] >= 0x30, b[j] <= 0x39 { votes = votes &* 10 &+ Int(b[j] - 0x30); j += 1 } }
                        if let rating, rating.isFinite { found[id] = ImdbRating(rating: rating, votes: votes) }
                    }
                }
                while j < n, b[j] != 0x0A { j += 1 }
                i = j + 1
            }
        }
        var out = [String: ImdbRating?]()
        for id in ids where isId(id) { out.updateValue(found[id], forKey: id) }
        return out
    }

    /// The DEFLATE data inside a gzip file (RFC 1952): after the header and its optional fields, before the 8-byte trailer.
    /// Apple's decompressor reads raw DEFLATE, not the gzip wrapper. nil when this is not a gzip file.
    public static func gzipPayload(_ d: Data) -> Data? {
        let s = d.startIndex, n = d.count
        guard n >= 18, d[s] == 0x1f, d[s + 1] == 0x8b, d[s + 2] == 8 else { return nil }
        let flg = d[s + 3]
        var p = 10
        if flg & 4 != 0 { guard p + 2 <= n else { return nil }; p += 2 + (Int(d[s + p]) | Int(d[s + p + 1]) << 8) }   // FEXTRA
        for bit: UInt8 in [8, 16] where flg & bit != 0 {   // FNAME, FCOMMENT: zero-terminated
            while p < n, d[s + p] != 0 { p += 1 }
            p += 1
        }
        if flg & 2 != 0 { p += 2 }   // FHCRC
        guard p < n - 8 else { return nil }
        return d[(s + p)..<(s + n - 8)]
    }
}

/// The shared record: {fetchedAt, values: {"tt…": [rating, votes] | null}}.
public struct RatingsRecord: Equatable, Sendable {
    public var fetchedAt: Int64
    public var values: [String: ImdbRating?]

    public init(fetchedAt: Int64, values: [String: ImdbRating?]) { self.fetchedAt = fetchedAt; self.values = values }

    public init?(record r: Record) {
        guard let f = (r["fetchedAt"] as? NSNumber)?.int64Value, let vs = r["values"] as? [String: Any] else { return nil }
        var values = [String: ImdbRating?]()
        for (k, v) in vs where ImdbRatings.isId(k) {
            if let a = v as? [Any], a.count >= 1, let rating = (a[0] as? NSNumber)?.doubleValue, rating.isFinite {
                values.updateValue(ImdbRating(rating: rating, votes: (a.count > 1 ? (a[1] as? NSNumber)?.intValue : nil) ?? 0), forKey: k)
            } else {
                values.updateValue(nil, forKey: k)
            }
        }
        self.init(fetchedAt: f, values: values)
    }

    public var record: Record {
        var vs = [String: Any]()
        for (k, v) in values { vs[k] = v.map { [$0.rating, $0.votes] as [Any] } ?? NSNull() }
        return ["fetchedAt": fetchedAt, "values": vs]
    }

    /// This download's values over the earlier ones.
    public func merged(_ new: [String: ImdbRating?], at now: Int64) -> RatingsRecord {
        var v = values
        for (k, x) in new { v.updateValue(x, forKey: k) }
        return RatingsRecord(fetchedAt: now, values: v)
    }

    public func rating(_ imdbId: String?) -> ImdbRating? {
        guard let id = imdbId, ImdbRatings.isId(id), let v = values[id] else { return nil }
        return v
    }
}
