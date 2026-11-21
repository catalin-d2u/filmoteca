import Foundation

/// Media identity shared with the LG client (see core/src/identity.js):
/// itemId = "f1_" + first 32 hex of SHA-256("hhfp1\n<size>\n" + head(64 KiB) + tail(64 KiB, non-overlapping)).
public enum MediaIdentity {
    public static let chunk: Int64 = 65536

    public struct ByteRange: Equatable, Codable { public let start: Int64; public let end: Int64 }   // inclusive end

    public static func ranges(size: Int64) -> [ByteRange] {
        if size <= 0 { return [] }
        let headEnd = min(size, chunk)
        var r = [ByteRange(start: 0, end: headEnd - 1)]
        let tailStart = max(headEnd, size - chunk)
        if tailStart < size { r.append(ByteRange(start: tailStart, end: size - 1)) }
        return r
    }

    public static func fingerprint(size: Int64, chunks: [Data]) throws -> String {
        let rs = ranges(size: size)
        guard rs.count == chunks.count else { throw CoreError.invalid("expected \(rs.count) chunks") }
        for (r, c) in zip(rs, chunks) where Int64(c.count) != r.end - r.start + 1 { throw CoreError.invalid("short chunk") }
        var h = SHA256Hasher()
        h.update("hhfp1\n\(size)\n")
        chunks.forEach { h.update($0) }
        return "f1_" + String(h.finalize().hexString.prefix(32))
    }

    /// reader(start, endInclusive) returns those bytes (SMB range read or HTTP Range GET).
    public static func fingerprint(size: Int64, reader: (Int64, Int64) async throws -> Data) async throws -> String {
        var chunks = [Data]()
        for r in ranges(size: size) { chunks.append(try await reader(r.start, r.end)) }
        return try fingerprint(size: size, chunks: chunks)
    }

    public static func locatorKey(kind: String, location: String, size: Int64, mtime: Int64?) -> String {
        "\(kind)|\(kind == "dlna" ? location : normalizePath(location))|\(size)|\(mtime.map(String.init) ?? "")"
    }
    public static func normalizePath(_ p: String) -> String {
        var s = p.replacingOccurrences(of: "\\", with: "/")
        while s.contains("//") { s = s.replacingOccurrences(of: "//", with: "/") }
        if !s.hasPrefix("/") { s = "/" + s }
        return s.precomposedStringWithCanonicalMapping
    }
}

public enum CoreError: Error, LocalizedError {
    case invalid(String), notFound(String), offline(String)
    public var errorDescription: String? {
        switch self { case .invalid(let s), .notFound(let s), .offline(let s): return s }
    }
}
