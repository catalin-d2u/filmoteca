import Foundation

/// Resume positions with the same conflict rules as core/src/progress.js (see the comments there).
public enum ProgressRules {
    public static let tickMs: Int64 = 10_000, liveWindowMs: Int64 = 30_000, minResumeMs: Int64 = 5_000
    public static func collection(_ profileId: String) throws -> String {
        guard profileId.range(of: "^[a-z0-9]{4,32}$", options: .regularExpression) != nil else { throw CoreError.invalid("bad profileId") }
        return "progress/" + profileId
    }
    /// Watched only in the last 30 s (or last 5% of a short clip); see core/src/progress.js.
    public static func isWatched(_ pos: Int64, _ dur: Int64) -> Bool {
        guard dur > 0 else { return false }
        return Double(dur - pos) <= min(30_000, Double(dur) * 0.05)
    }
    public static func resumePoint(_ rec: Record?) -> Int64 {
        guard let r = rec, (r["watched"] as? Bool) != true else { return 0 }
        let p = int64(r["positionMs"])
        return p < minResumeMs ? 0 : p
    }
    public static func int64(_ v: Any?) -> Int64 { (v as? NSNumber)?.int64Value ?? (v as? Int64) ?? Int64(v as? Int ?? 0) }
    public static func randId(_ n: Int) -> String { String((0..<n).map { _ in "abcdefghijklmnopqrstuvwxyz0123456789".randomElement()! }) }
}

public struct PendingSave: Codable, Sendable { public var body: [String: AnyCodable]; public var createdAt: Int64 }

public struct SyncState: Sendable { public var waitingToSync: Bool; public var superseded: Bool; public var error: String?; public var attempt: Int }

public final class ProgressSession: @unchecked Sendable {
    public let store: RecordStore, profileId: String, itemId: String, sessionId: String, collection: String
    public var durationMs: Int64
    public private(set) var observed = ""
    private var lastAckAt: Int64 = 0, lastTickSaveAt: Int64 = 0
    public private(set) var pending: [(body: Record, createdAt: Int64)] = []
    public private(set) var superseded: Record?
    public private(set) var attempt = 0
    private let now: () -> Int64
    public var onState: ((SyncState) -> Void)?
    public var persistQueue: (([(body: Record, createdAt: Int64)], String) -> Void)?

    public init(store: RecordStore, profileId: String, itemId: String, durationMs: Int64 = 0, sessionId: String? = nil,
                now: @escaping () -> Int64 = { Int64(Date().timeIntervalSince1970 * 1000) }) throws {
        self.store = store; self.profileId = profileId; self.itemId = itemId; self.durationMs = durationMs
        self.sessionId = sessionId ?? ProgressRules.randId(10); self.now = now
        self.collection = try ProgressRules.collection(profileId)
    }

    public func start() async throws -> (record: Record?, resumeMs: Int64) {
        let rec = try await store.get(collection, itemId)
        observed = rec?["hlc"] as? String ?? ""; lastAckAt = now(); superseded = nil
        if durationMs == 0, let d = rec?["durationMs"] { durationMs = ProgressRules.int64(d) }
        return (rec, ProgressRules.resumePoint(rec))
    }
    /// Foreground / before resuming playback: adopt a newer record from another device.
    public func refresh() async throws -> (changed: Bool, record: Record?, resumeMs: Int64) {
        let rec = try await store.get(collection, itemId)
        if let r = rec, let h = r["hlc"] as? String, HLC.compare(h, observed) > 0, r["sessionId"] as? String != sessionId {
            observed = h; pending = []; persist(); lastAckAt = now(); emit()
            return (true, r, ProgressRules.resumePoint(r))
        }
        return (false, rec, 0)
    }
    func body(_ event: String, _ pos: Int64) -> Record {
        let watched: Bool
        switch event {
        case "markWatched", "complete": watched = true
        case "markUnwatched", "startOver": watched = false
        default: watched = ProgressRules.isWatched(pos, durationMs)
        }
        return ["profileId": profileId, "itemId": itemId, "positionMs": max(0, pos), "durationMs": durationMs, "event": event,
                "watched": watched, "sessionId": sessionId, "basis": observed]
    }
    @discardableResult public func tick(_ pos: Int64) async throws -> Bool {
        let t = now(); if t - lastTickSaveAt < ProgressRules.tickMs { return false }
        lastTickSaveAt = t; return try await save("tick", pos)
    }
    @discardableResult public func save(_ event: String, _ pos: Int64) async throws -> Bool {
        if superseded != nil { return false }
        if event != "tick" { lastTickSaveAt = now() }
        pending = [(body(event, pos), now())]; persist(); emit()
        return try await flush()
    }
    @discardableResult public func pause(_ p: Int64) async throws -> Bool { try await save("pause", p) }
    @discardableResult public func stop(_ p: Int64) async throws -> Bool { try await save("stop", p) }
    @discardableResult public func seeked(_ p: Int64) async throws -> Bool { try await save("seek", p) }
    @discardableResult public func background(_ p: Int64) async throws -> Bool { try await save("background", p) }
    @discardableResult public func startOver() async throws -> Bool { try await save("startOver", 0) }
    @discardableResult public func complete() async throws -> Bool { try await save("complete", durationMs) }

    @discardableResult public func flush() async throws -> Bool {
        guard let item = pending.first else { return false }
        let created = item.createdAt
        do {
            let res = try await store.put(collection, itemId, item.body, guard: { [self] current in
                guard let cur = current, cur["sessionId"] as? String != sessionId,
                      HLC.compare(cur["hlc"] as? String, observed) > 0 else { return nil }
                let t = now()
                let live = t - lastAckAt <= ProgressRules.liveWindowMs && t - created <= ProgressRules.liveWindowMs
                return live ? nil : "superseded"
            })
            attempt = 0
            if !pending.isEmpty { pending.removeFirst() }
            switch res {
            case .written(let r): observed = r["hlc"] as? String ?? observed; lastAckAt = now(); persist(); emit(); return true
            case .refused(_, let cur): superseded = cur; observed = cur["hlc"] as? String ?? observed; pending = []; persist(); emit(); return false
            }
        } catch { attempt += 1; emit(error.localizedDescription); throw error }
    }
    public var retryDelay: TimeInterval { min(60, pow(2, Double(min(6, attempt)))) }
    public var state: SyncState { SyncState(waitingToSync: !pending.isEmpty, superseded: superseded != nil, error: nil, attempt: attempt) }
    /// After an abrupt exit: restored saves are not live, so they lose to a newer foreign record.
    public func restoreQueue(_ list: [(body: Record, createdAt: Int64)], observed obs: String) {
        pending = Array(list.suffix(1)); observed = obs.isEmpty ? (pending.first?.body["basis"] as? String ?? "") : obs; lastAckAt = 0
    }
    private func persist() { persistQueue?(pending, observed) }
    private func emit(_ err: String? = nil) { var s = state; s.error = err; onState?(s) }

    public static func continueWatching(_ byItem: [String: Record], limit: Int = 30) -> [Record] {
        byItem.values.filter { ($0["watched"] as? Bool) != true && ProgressRules.int64($0["positionMs"]) >= ProgressRules.minResumeMs }
            .sorted { HLC.compare($0["hlc"] as? String, $1["hlc"] as? String) > 0 }.prefix(limit).map { $0 }
    }
}

/// Small helper to persist [String: Any] bodies in Codable form (pending queue in UserDefaults/files).
public struct AnyCodable: Codable, @unchecked Sendable {
    public let value: Any
    public init(_ v: Any) { value = v }
    public init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() { value = NSNull() } else if let b = try? c.decode(Bool.self) { value = b } else if let i = try? c.decode(Int64.self) { value = i }
        else if let d = try? c.decode(Double.self) { value = d } else if let s = try? c.decode(String.self) { value = s }
        else if let a = try? c.decode([AnyCodable].self) { value = a.map { $0.value } } else { value = try c.decode([String: AnyCodable].self).mapValues { $0.value } }
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch value {
        case let b as Bool where RecordCodec.isBool(value): try c.encode(b)
        case let n as NSNumber: try c.encode(n.int64Value)
        case let i as Int: try c.encode(i)
        case let i as Int64: try c.encode(i)
        case let s as String: try c.encode(s)
        case let a as [Any]: try c.encode(a.map(AnyCodable.init))
        case let o as [String: Any]: try c.encode(o.mapValues(AnyCodable.init))
        default: try c.encodeNil()
        }
    }
}
