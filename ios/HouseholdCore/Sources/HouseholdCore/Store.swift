import Foundation

/// Versioned append-only record store on the share. Mirrors core/src/store.js:
/// <root>/v1/<collection>/<key>~<hlc>.json, one file per save, checksum per file, HLC ordering.
public protocol ShareAdapter: Sendable {
    func list(_ dir: String) async throws -> [String]          // file names; [] when dir is missing
    func read(_ path: String) async throws -> Data
    func writeNew(_ path: String, _ data: Data) async throws  // must fail if the file exists
    func remove(_ path: String) async throws
    func mkdirp(_ dir: String) async throws
}

public typealias Record = [String: Any]

// MARK: - Hybrid logical clock
public final class HLC: @unchecked Sendable {
    public let device: String
    private let now: () -> Int64
    private var wall: Int64 = 0, counter: Int = 0
    private let lock = NSLock()
    public init(device: String, now: @escaping () -> Int64 = { Int64(Date().timeIntervalSince1970 * 1000) }) {
        precondition(device.range(of: "^[a-z0-9]{1,16}$", options: .regularExpression) != nil, "deviceId must be [a-z0-9]{1,16}")
        self.device = device; self.now = now
    }
    public func tick() -> String {
        lock.lock(); defer { lock.unlock() }
        let t = now()
        if t > wall { wall = t; counter = 0 } else { counter += 1 }
        if counter > 9999 { wall += 1; counter = 0 }
        return HLC.format(wall, counter, device)
    }
    /// The clock's time now, on its own scale (never before anything it has seen), without advancing it.
    public func peek() -> Int64 { lock.lock(); defer { lock.unlock() }; return max(now(), wall) }
    public func observe(_ s: String) {
        guard let p = HLC.parse(s) else { return }
        lock.lock(); defer { lock.unlock() }
        if p.wall > wall || (p.wall == wall && p.counter >= counter) { wall = p.wall; counter = p.counter }
    }
    public static func format(_ wall: Int64, _ counter: Int, _ device: String) -> String {
        String(format: "%015lld-%04d-", wall, counter) + device
    }
    public static func parse(_ s: String) -> (wall: Int64, counter: Int, device: String)? {
        let parts = s.split(separator: "-", maxSplits: 2).map(String.init)
        func digits(_ x: String) -> Bool { x.utf8.allSatisfy { $0 >= 48 && $0 <= 57 } }   // no sign: a "-001" counter would run backwards
        guard parts.count == 3, parts[0].count == 15, parts[1].count == 4, digits(parts[0]), digits(parts[1]), let w = Int64(parts[0]), let c = Int(parts[1]) else { return nil }
        return (w, c, parts[2])
    }
    /// Fixed-width fields make lexical order = causal order.
    public static func compare(_ a: String?, _ b: String?) -> Int {
        let x = a ?? "", y = b ?? ""
        if x == y { return 0 }; if x.isEmpty { return -1 }; if y.isEmpty { return 1 }
        return x < y ? -1 : 1
    }
}

// MARK: - Codec (byte-identical canonical form with the JS client)
public enum RecordCodec {
    /// JSON.stringify-compatible canonical serialisation with sorted keys.
    public static func canonical(_ v: Any?) -> String {
        guard let v = v, !(v is NSNull) else { return "null" }
        if let b = v as? Bool, isBool(v) { return b ? "true" : "false" }
        if let n = v as? NSNumber { return number(n) }
        if let i = v as? Int { return String(i) }
        if let i = v as? Int64 { return String(i) }
        if let d = v as? Double { return number(NSNumber(value: d)) }
        if let s = v as? String { return quote(s) }
        if let a = v as? [Any] { return "[" + a.map { canonical($0) }.joined(separator: ",") + "]" }
        if let o = v as? [String: Any] {
            return "{" + o.keys.sorted(by: utf16Less).map { quote($0) + ":" + canonical(o[$0]) }.joined(separator: ",") + "}"
        }
        return "null"
    }
    static func utf16Less(_ a: String, _ b: String) -> Bool { Array(a.utf16).lexicographicallyPrecedes(Array(b.utf16)) }
    static func isBool(_ v: Any) -> Bool {
        if v is Bool && !(v is NSNumber) { return true }
        if let n = v as? NSNumber { return numberIsBool(n) }
        return false
    }
    static func numberIsBool(_ n: NSNumber) -> Bool {
        #if canImport(Darwin)
        return CFGetTypeID(n) == CFBooleanGetTypeID()
        #else
        return String(cString: n.objCType) == "c"
        #endif
    }
    static func number(_ n: NSNumber) -> String {
        if numberIsBool(n) { return n.boolValue ? "true" : "false" }
        let d = n.doubleValue
        if d == d.rounded() && abs(d) < 9_007_199_254_740_992 { return String(Int64(d)) }
        return String(d)   // records only use integers; kept for completeness
    }
    static func quote(_ s: String) -> String {
        var out = "\""
        for u in s.unicodeScalars {
            switch u {
            case "\"": out += "\\\""
            case "\\": out += "\\\\"
            case "\n": out += "\\n"
            case "\r": out += "\\r"
            case "\t": out += "\\t"
            case "\u{08}": out += "\\b"
            case "\u{0C}": out += "\\f"
            default:
                if u.value < 0x20 { out += String(format: "\\u%04x", u.value) } else { out.unicodeScalars.append(u) }
            }
        }
        return out + "\""
    }
    public static func crc(_ body: Record) -> String { String(SHA256Hasher.hex(canonical(body)).prefix(16)) }
    public static func encode(_ rec: Record) -> Data {
        var body = rec; body.removeValue(forKey: "crc")
        body["crc"] = crc(body)
        return (canonical(body) + "\n").data(using: .utf8)!
    }
    public static func decode(_ data: Data) -> Record? {
        guard let obj = try? JSONSerialization.jsonObject(with: data) as? Record, let c = obj["crc"] as? String else { return nil }
        var body = obj; body.removeValue(forKey: "crc")
        return crc(body) == c ? obj : nil
    }
}

// MARK: - Store
public final class RecordStore: @unchecked Sendable {
    public static let keep = 4
    public let adapter: ShareAdapter, root: String, hlc: HLC
    public init(adapter: ShareAdapter, root: String = "HouseholdPlayer", hlc: HLC) {
        self.adapter = adapter; self.root = root.hasSuffix("/") ? String(root.dropLast()) : root; self.hlc = hlc
    }
    public func dir(_ collection: String) -> String { root + "/v1/" + collection }
    public static func fileName(_ key: String, _ hlc: String) -> String { key + "~" + hlc + ".json" }
    public static func parseFileName(_ name: String) -> (key: String, hlc: String)? {
        guard name.hasSuffix(".json"), let tilde = name.lastIndex(of: "~") else { return nil }
        let key = String(name[..<tilde]), hlc = String(name[name.index(after: tilde)..<name.index(name.endIndex, offsetBy: -5)])
        guard key.range(of: "^[A-Za-z0-9_.-]{1,80}$", options: .regularExpression) != nil,
              hlc.range(of: "^[0-9]{15}-[0-9]{4}-[a-z0-9]{1,16}$", options: .regularExpression) != nil else { return nil }
        return (key, hlc)
    }
    /// Versions per key, newest first, from file names only.
    public func index(_ collection: String) async throws -> [String: [String]] {
        var byKey = [String: [String]]()
        for name in try await adapter.list(dir(collection)) { if let p = RecordStore.parseFileName(name) { byKey[p.key, default: []].append(p.hlc) } }
        return byKey.mapValues { $0.sorted(by: >) }
    }
    /// Newest version that reads back whole. A damaged file, or one removed meanwhile (compaction on another device), is
    /// passed over; a read that FAILED is not: answering with an older version would let the next save sort before the
    /// newest one, so the call fails instead (same as core/src/store.js).
    func newestValid(_ collection: String, _ key: String, _ versions: [String]) async throws -> Record? {
        for v in versions {
            let data: Data
            do { data = try await adapter.read(dir(collection) + "/" + RecordStore.fileName(key, v)) } catch {
                if RecordStore.isGone(error) { continue }
                throw error
            }
            if let rec = RecordCodec.decode(data), rec["hlc"] as? String == v, rec["key"] as? String == key {
                hlc.observe(v); return rec
            }
        }
        return nil
    }
    /// The file is not there (any more): ENOENT from SMB, notFound from a test share, "550" from an FTP-like server.
    public static func isGone(_ e: Error) -> Bool {
        if let c = e as? CoreError, case .notFound = c { return true }
        let ns = e as NSError
        if ns.domain == NSPOSIXErrorDomain && ns.code == Int(ENOENT) { return true }
        if ns.domain == NSCocoaErrorDomain && (ns.code == CocoaError.Code.fileNoSuchFile.rawValue || ns.code == CocoaError.Code.fileReadNoSuchFile.rawValue) { return true }
        let text = String(describing: e) + " " + e.localizedDescription
        return text.range(of: #"NOT_FOUND|ENOENT|no such file|not exist|\b550\b"#, options: [.regularExpression, .caseInsensitive]) != nil
    }
    public func get(_ collection: String, _ key: String) async throws -> Record? {
        let idx = try await index(collection)
        return try await newestValid(collection, key, idx[key] ?? [])
    }
    private struct Found: @unchecked Sendable { let key: String; let record: Record? }
    /// Newest valid record of every key. `known`: records read earlier; a key whose newest version is still that record
    /// is not read again (a version never changes once written), so a refresh costs one listing plus what really changed.
    /// Reads run a few at a time: one after the other was slow with many titles, and hundreds at once overwhelm a router.
    public func getAll(_ collection: String, known: [String: Record] = [:], parallel: Int = 6) async throws -> [String: Record] {
        var out = [String: Record](), todo = [(key: String, versions: [String])]()
        for (k, vs) in try await index(collection) {
            if let have = known[k], let h = have["hlc"] as? String, h == vs.first, have["key"] as? String == k { out[k] = have; hlc.observe(h) }
            else { todo.append((k, vs)) }
        }
        let jobs = todo, width = max(1, parallel)
        let found = try await withThrowingTaskGroup(of: Found.self, returning: [Found].self) { group in
            var next = 0, got = [Found]()
            while next < jobs.count && next < width {
                let job = jobs[next]; next += 1
                group.addTask { Found(key: job.key, record: try await self.newestValid(collection, job.key, job.versions)) }
            }
            while let f = try await group.next() {
                got.append(f)
                if next < jobs.count {
                    let job = jobs[next]; next += 1
                    group.addTask { Found(key: job.key, record: try await self.newestValid(collection, job.key, job.versions)) }
                }
            }
            return got
        }
        for f in found { if let r = f.record { out[f.key] = r } }
        return out
    }
    public enum PutResult { case written(Record), refused(reason: String, current: Record) }
    /// guard returns nil to write, or a reason to refuse.
    public func put(_ collection: String, _ key: String, _ body: Record, guard check: ((Record?) -> String?)? = nil) async throws -> PutResult {
        guard key.range(of: "^[A-Za-z0-9_.-]{1,80}$", options: .regularExpression) != nil else { throw CoreError.invalid("bad key") }
        let current = try await get(collection, key)
        if let check = check, let reason = check(current), let cur = current { return .refused(reason: reason, current: cur) }
        let v = hlc.tick()
        var rec = body
        rec["schema"] = 1; rec["key"] = key; rec["hlc"] = v; rec["device"] = hlc.device
        if let c = current?["hlc"] as? String { rec["prev"] = c }
        try await adapter.mkdirp(dir(collection))
        try await adapter.writeNew(dir(collection) + "/" + RecordStore.fileName(key, v), RecordCodec.encode(rec))
        return .written(rec)
    }
    /// Deletes all but the newest `keep` versions of every key. While `busy()` answers true (a video is starting, say),
    /// it waits between deletions.
    @discardableResult
    public func compact(_ collection: String, keep: Int = RecordStore.keep, busy: (@Sendable () -> Bool)? = nil, waitMs: UInt64 = 2000) async throws -> Int {
        var n = 0
        for (k, vs) in try await index(collection) {
            for v in vs.dropFirst(max(1, keep)) {
                while let b = busy, b() { try await Task.sleep(nanoseconds: waitMs * 1_000_000) }
                try? await adapter.remove(dir(collection) + "/" + RecordStore.fileName(k, v)); n += 1
            }
        }
        return n
    }
}
