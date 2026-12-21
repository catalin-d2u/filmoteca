import Foundation

/// Resume positions with the same conflict rules as core/src/progress.js (see the comments there).
public enum ProgressRules {
    public static let tickMs: Int64 = 10_000, liveWindowMs: Int64 = 30_000, minResumeMs: Int64 = 5_000, lateMs: Int64 = 5_000
    public static func collection(_ profileId: String) throws -> String {
        guard profileId.range(of: "^[a-z0-9]{4,32}$", options: .regularExpression) != nil else { throw CoreError.invalid("bad profileId") }
        return "progress/" + profileId
    }
    /// Watched only in the last 30 s (or last 5% of a short clip); see core/src/progress.js.
    public static func isWatched(_ pos: Int64, _ dur: Int64) -> Bool {
        guard dur > 0 else { return false }
        return Double(dur) - Double(pos) <= min(30_000, Double(dur) * 0.05)   // in Double: no overflow whatever the values
    }
    public static func resumePoint(_ rec: Record?) -> Int64 {
        guard let r = rec, (r["watched"] as? Bool) != true else { return 0 }
        let p = int64(r["positionMs"])
        return p < minResumeMs ? 0 : p
    }
    public static func int64(_ v: Any?) -> Int64 { Num.int64(v) ?? 0 }
    /// A positive whole number of ms from a JSON value (not a bool), else nil; core/src/progress.js validMs + Math.floor.
    static func validMs(_ v: Any?) -> Int64? {
        guard let v, !RecordCodec.isBool(v) else { return nil }
        if let i = v as? Int64 { return i > 0 ? Num.clamp(i) : nil }
        if let i = v as? Int { return i > 0 ? Num.clamp(Int64(i)) : nil }
        guard let d = (v as? Double) ?? (v as? NSNumber)?.doubleValue, d.isFinite, d > 0 else { return nil }
        return Num.clamp(d.rounded(.down))
    }
    /// When a record was played, on the scale of version names: its "at" (made then, on the device's version clock) when
    /// earlier than its version name, as for a save queued while the stick did not answer and delivered when the app opened
    /// again; else its version name less "late" (a leftover queued by an older version); else its version name
    /// (core/src/progress.js playedAt).
    public static func playedAt(_ r: Record) -> Int64 {
        guard let p = HLC.parse(r["hlc"] as? String ?? "") else { return 0 }
        if let at = validMs(r["at"]) { return min(p.wall, at) }
        if let late = validMs(r["late"]) { return max(0, p.wall - min(late, p.wall)) }
        return p.wall
    }
    /// Newest played first; the same moment: by version name.
    public static func playedBefore(_ a: Record, _ b: Record) -> Bool {
        let x = playedAt(a), y = playedAt(b)
        return x != y ? x < y : HLC.compare(a["hlc"] as? String, b["hlc"] as? String) < 0
    }
    public static func randId(_ n: Int) -> String { String((0..<n).map { _ in "abcdefghijklmnopqrstuvwxyz0123456789".randomElement()! }) }
}

public struct PendingSave: Codable, Sendable { public var body: [String: AnyCodable]; public var createdAt: Int64 }

public struct SyncState: Sendable { public var waitingToSync: Bool; public var superseded: Bool; public var error: String?; public var attempt: Int }

public final class ProgressSession: @unchecked Sendable {
    public let store: RecordStore, profileId: String, itemId: String, sessionId: String, collection: String
    public typealias Queued = (body: Record, createdAt: Int64)
    /// Everything that changes, behind one lock: the player sets the duration and reads the state on the main thread
    /// while a save runs elsewhere.
    private struct Vars {
        var durationMs: Int64
        var observed = "", lastAckAt: Int64 = 0, lastTickSaveAt: Int64 = 0, startedAt: Int64 = 0
        var pending: [Queued] = [], superseded: Record?, attempt = 0, byPlayTime = false
    }
    private var v: Vars
    private let lock = NSLock()
    /// One start, save, flush or refresh at a time, in the order they were asked for (see SerialGate).
    private let gate = SerialGate()
    private let now: () -> Int64
    public var onState: ((SyncState) -> Void)?
    public var persistQueue: (([Queued], String) -> Void)?

    private func with<T>(_ f: (inout Vars) throws -> T) rethrows -> T { lock.lock(); defer { lock.unlock() }; return try f(&v) }
    public var durationMs: Int64 { get { with { $0.durationMs } } set { with { $0.durationMs = newValue } } }
    public var observed: String { with { $0.observed } }
    public var pending: [Queued] { with { $0.pending } }
    public var superseded: Record? { with { $0.superseded } }
    public var attempt: Int { with { $0.attempt } }

    public init(store: RecordStore, profileId: String, itemId: String, durationMs: Int64 = 0, sessionId: String? = nil,
                now: @escaping () -> Int64 = { Int64(Date().timeIntervalSince1970 * 1000) }) throws {
        self.store = store; self.profileId = profileId; self.itemId = itemId
        self.sessionId = sessionId ?? ProgressRules.randId(10); self.now = now
        self.collection = try ProgressRules.collection(profileId)
        v = Vars(durationMs: durationMs)
        v.startedAt = now()   // local time this viewing began (see the guard in flush)
    }

    public func start() async throws -> (record: Record?, resumeMs: Int64) {
        await gate.enter(); defer { gate.leave() }
        let rec = try await store.get(collection, itemId)
        let t = now()
        with { v in
            v.observed = rec?["hlc"] as? String ?? ""; v.lastAckAt = t; v.superseded = nil
            if v.durationMs == 0, let d = rec?["durationMs"] { v.durationMs = ProgressRules.int64(d) }
        }
        return (rec, ProgressRules.resumePoint(rec))
    }
    /// Starts a viewing while the stick can't be reached (a downloaded episode on the road): `observed` is the stick's
    /// version this phone knew (OfflineProgress.observed), so the save delivered later replaces that one, and still loses
    /// to anything another device saved meanwhile.
    public func startOffline(observed: String) {
        store.hlc.observe(observed)
        with { v in v.observed = observed; v.superseded = nil }
    }
    /// Foreground / before resuming playback: adopt a newer record from another device.
    public func refresh() async throws -> (changed: Bool, record: Record?, resumeMs: Int64) {
        await gate.enter(); defer { gate.leave() }
        let rec = try await store.get(collection, itemId)
        if let r = rec, let h = r["hlc"] as? String, HLC.compare(h, observed) > 0, r["sessionId"] as? String != sessionId {
            let t = now()
            with { v in v.observed = h; v.pending = []; v.lastAckAt = t }
            persist(); emit()
            return (true, r, ProgressRules.resumePoint(r))
        }
        return (false, rec, 0)
    }
    func body(_ event: String, _ pos: Int64) -> Record {
        let (dur, obs) = with { ($0.durationMs, $0.observed) }
        let watched: Bool
        switch event {
        case "markWatched", "complete": watched = true
        case "markUnwatched", "startOver": watched = false
        default: watched = ProgressRules.isWatched(pos, dur)
        }
        var b: Record = ["profileId": profileId, "itemId": itemId, "positionMs": max(0, Num.clamp(pos)), "durationMs": max(0, Num.clamp(dur)), "event": event,
                         "watched": watched, "sessionId": sessionId, "basis": obs, "at": store.hlc.peek()]   // see playedAt
        if event == "hide" { b["hidden"] = true }   // "Scoate din Continuă vizionarea": out of the row, spot kept; any later save shows it again
        return b
    }
    @discardableResult public func tick(_ pos: Int64) async throws -> Bool {
        let t = now()
        let due = with { v -> Bool in
            if t - v.lastTickSaveAt < ProgressRules.tickMs { return false }
            v.lastTickSaveAt = t; return true
        }
        return due ? try await save("tick", pos) : false
    }
    @discardableResult public func save(_ event: String, _ pos: Int64) async throws -> Bool {
        await gate.enter(); defer { gate.leave() }
        if superseded != nil { return false }
        let b = body(event, pos), t = now()
        with { v in if event != "tick" { v.lastTickSaveAt = t }; v.pending = [(b, t)] }
        persist(); emit()
        return try await flushNow()
    }
    @discardableResult public func pause(_ p: Int64) async throws -> Bool { try await save("pause", p) }
    @discardableResult public func stop(_ p: Int64) async throws -> Bool { try await save("stop", p) }
    @discardableResult public func seeked(_ p: Int64) async throws -> Bool { try await save("seek", p) }
    @discardableResult public func background(_ p: Int64) async throws -> Bool { try await save("background", p) }
    @discardableResult public func startOver() async throws -> Bool { try await save("startOver", 0) }
    @discardableResult public func complete() async throws -> Bool { try await save("complete", durationMs) }

    @discardableResult public func flush() async throws -> Bool {
        await gate.enter(); defer { gate.leave() }
        return try await flushNow()
    }
    private func flushNow() async throws -> Bool {
        guard let item = with({ $0.pending.first }) else { return false }
        let created = item.createdAt, me = store.hlc.device
        var body = item.body
        if ProgressRules.validMs(body["at"]) == nil, created > 0, now() - created > ProgressRules.lateMs { body["late"] = now() - created }   // queued by an older version: see playedAt
        do {
            let res = try await store.put(collection, itemId, body, guard: { [self] current in
                guard let cur = current, cur["sessionId"] as? String != sessionId else { return nil }
                let (obs, startedAt, lastAck) = with { ($0.observed, $0.startedAt, $0.lastAckAt) }
                guard HLC.compare(cur["hlc"] as? String, obs) > 0 else { return nil }   // we already saw it
                // a viewing on the road that this phone could not compare with the stick: the one played last counts
                if with({ $0.byPlayTime }), (ProgressRules.validMs(body["at"]) ?? created) > ProgressRules.playedAt(cur) { return nil }
                // Written by this same device before this viewing began, e.g. when the share did not answer at the start
                // and the record could not be read: same clock, so the order is certain, and nothing another device did
                // is overwritten (same rule as core/src/progress.js).
                if let p = HLC.parse(cur["hlc"] as? String ?? ""), p.device == me, p.wall < startedAt { return nil }
                let t = now()
                let live = t - lastAck <= ProgressRules.liveWindowMs && t - created <= ProgressRules.liveWindowMs
                return live ? nil : "superseded"
            })
            let t = now()
            switch res {
            case .written(let r):
                with { v in v.attempt = 0; if !v.pending.isEmpty { v.pending.removeFirst() }; v.observed = r["hlc"] as? String ?? v.observed; v.lastAckAt = t }
                persist(); emit(); return true
            case .refused(_, let cur):
                with { v in v.attempt = 0; v.superseded = cur; v.observed = cur["hlc"] as? String ?? v.observed; v.pending = [] }
                persist(); emit(); return false
            }
        } catch { with { $0.attempt += 1 }; emit(error.localizedDescription); throw error }
    }
    public var retryDelay: TimeInterval { min(60, pow(2, Double(min(6, attempt)))) }
    public var state: SyncState { with { SyncState(waitingToSync: !$0.pending.isEmpty, superseded: $0.superseded != nil, error: nil, attempt: $0.attempt) } }
    /// After an abrupt exit: restored saves are not live, so they lose to a newer foreign record. The leftover counts as
    /// made when it was queued, so a record this device wrote after it is not overwritten by it.
    /// `byPlayTime`: a save of a viewing without the stick; it replaces another device's record when it was played later.
    public func restoreQueue(_ list: [Queued], observed obs: String, byPlayTime: Bool = false) {
        with { v in
            v.byPlayTime = byPlayTime
            v.pending = Array(list.suffix(1)); v.observed = obs.isEmpty ? (v.pending.first?.body["basis"] as? String ?? "") : obs
            v.lastAckAt = 0; v.startedAt = v.pending.first?.createdAt ?? 0
        }
    }
    private func persist() { let (p, o) = with { ($0.pending, $0.observed) }; persistQueue?(p, o) }
    private func emit(_ err: String? = nil) { var s = state; s.error = err; onState?(s) }

    /// The "Continuă vizionarea" row, newest played first (playedAt; core/src/progress.js continueWatching). Without `groupOf`: every open
    /// item (resumable, not watched, not hidden). With `groupOf` (item id → the title it belongs to) a series has one card,
    /// decided by the episode played last: still open → that episode; finished → the next one not watched yet, from
    /// `nextOf` (item id → next item id; marked "upNext", from its own spot if started before); hidden → nothing (its older
    /// episodes stay out too). An episode only just opened decides nothing. Items `groupOf` knows nothing about are left out.
    public static func continueWatching(_ byItem: [String: Record], limit: Int = 30, groupOf: ((String) -> String?)? = nil,
                                        nextOf: ((String) -> String?)? = nil) -> [Record] {
        let all = byItem.values.filter { !($0["itemId"] as? String ?? "").isEmpty }
            .sorted { ProgressRules.playedBefore($1, $0) }
        func hidden(_ r: Record) -> Bool { (r["hidden"] as? Bool) == true }
        func watched(_ r: Record) -> Bool { (r["watched"] as? Bool) == true }
        func open(_ r: Record) -> Bool { !watched(r) && ProgressRules.int64(r["positionMs"]) >= ProgressRules.minResumeMs }
        let cap = max(0, limit)
        guard let groupOf else { return Array(all.filter { open($0) && !hidden($0) }.prefix(cap)) }
        var seen = Set<String>(), out: [Record] = []
        for r in all where out.count < cap {
            let id = r["itemId"] as? String ?? ""
            guard let g = groupOf(id), !seen.contains(g) else { continue }
            if !hidden(r) && !watched(r) && !open(r) { continue }   // only just opened: the episode before it still decides
            seen.insert(g)
            if hidden(r) { continue }
            if !watched(r) { out.append(r); continue }
            var n = nextOf?(id), nr = n.flatMap { byItem[$0] }, steps = 0
            while let cur = n, let x = nr, watched(x), !hidden(x), steps < 1000 { steps += 1; n = nextOf?(cur); nr = n.flatMap { byItem[$0] } }   // watched again: past the ones seen already
            guard let next = n else { continue }   // the last episode on the stick
            if let x = nr, watched(x) || hidden(x) { continue }   // the next one taken out
            var card: Record = ["itemId": next, "positionMs": ProgressRules.int64(nr?["positionMs"]), "durationMs": ProgressRules.int64(nr?["durationMs"]),
                                "watched": false, "hlc": r["hlc"] as? String ?? "", "upNext": true]
            if let at = ProgressRules.validMs(r["at"]) { card["at"] = at }   // played when the finished one was
            if let late = ProgressRules.validMs(r["late"]) { card["late"] = late }
            out.append(card)
        }
        return out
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
