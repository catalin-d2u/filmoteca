import XCTest
import Foundation
@testable import HouseholdCore

/// A clock the tests move by hand.
final class ClockBox: @unchecked Sendable { var t: Int64; init(_ t: Int64) { self.t = t } }

/// A share that fails at random, like a router that drops answers: listings and reads fail, a write fails before it
/// starts, leaves half a file, or is done but its answer is lost.
actor ChaosFiles {
    var files = [String: Data]()
    func list(_ dir: String) -> [String] { let pre = dir + "/"; return files.keys.filter { $0.hasPrefix(pre) && !$0.dropFirst(pre.count).contains("/") }.map { String($0.dropFirst(pre.count)) } }
    func get(_ p: String) -> Data? { files[p] }
    func set(_ p: String, _ d: Data?) { files[p] = d }
}
final class ChaosShare: ShareAdapter, @unchecked Sendable {
    let files = ChaosFiles()
    private let lock = NSLock()
    private var rng: Rng
    var failRate: Double
    init(seed: UInt64, failRate: Double) { rng = Rng(seed); self.failRate = failRate }
    func roll(_ p: Double) -> Bool { lock.lock(); defer { lock.unlock() }; return rng.chance(p) }
    func list(_ dir: String) async throws -> [String] { if roll(failRate) { throw CoreError.offline("list") }; return await files.list(dir) }
    func read(_ path: String) async throws -> Data {
        if roll(failRate) { throw CoreError.offline("read timed out") }
        guard let d = await files.get(path) else { throw CoreError.notFound(path) }
        return d
    }
    func writeNew(_ path: String, _ data: Data) async throws {
        if roll(failRate) { throw CoreError.offline("write refused") }
        if await files.get(path) != nil { throw CoreError.invalid("EEXIST") }
        if roll(failRate / 2) { await files.set(path, data.prefix(data.count / 2)); throw CoreError.offline("connection reset") }   // half a file stays
        await files.set(path, data)
        if roll(failRate / 2) { throw CoreError.offline("answer lost") }   // written, but the answer never came
    }
    func remove(_ path: String) async throws { if roll(failRate) { throw CoreError.offline("rm") }; await files.set(path, nil) }
    func mkdirp(_ dir: String) async throws { if roll(failRate) { throw CoreError.offline("mkdir") } }
}

/// A share whose reads can be made to fail or to find nothing, and that counts reads and how many run at once.
final class Rigged: ShareAdapter, @unchecked Sendable {
    let inner: ShareAdapter
    private let lock = NSLock()
    private var failing: String?, gone: String?
    private var inFlight = 0
    private(set) var reads = 0, maxInFlight = 0
    init(_ inner: ShareAdapter) { self.inner = inner }
    func set(failing f: String?, gone g: String? = nil) { lock.lock(); failing = f; gone = g; lock.unlock() }
    func resetCounters() { lock.lock(); reads = 0; maxInFlight = 0; lock.unlock() }
    private func begin() -> (String?, String?) { lock.lock(); defer { lock.unlock() }; reads += 1; inFlight += 1; maxInFlight = max(maxInFlight, inFlight); return (failing, gone) }
    private func end() { lock.lock(); inFlight -= 1; lock.unlock() }
    func list(_ dir: String) async throws -> [String] { try await inner.list(dir) }
    func read(_ path: String) async throws -> Data {
        let (f, g) = begin()
        defer { end() }
        if let f, path.contains(f) { throw CoreError.offline("read timed out") }
        if let g, path.contains(g) { throw CoreError.notFound(path) }
        try await Task.sleep(nanoseconds: 2_000_000)   // so that parallel reads overlap
        return try await inner.read(path)
    }
    func writeNew(_ path: String, _ data: Data) async throws { try await inner.writeNew(path, data) }
    func remove(_ path: String) async throws { try await inner.remove(path) }
    func mkdirp(_ dir: String) async throws { try await inner.mkdirp(dir) }
}

final class StressTests: XCTestCase {
    let col = "progress/aaaa1111"

    // MARK: store
    func testOnAChaoticShareTheStoreNeverAnswersOlderThanTheLastWrite() async throws {
        for round in 0..<25 {
            let share = ChaosShare(seed: Fz.seed &+ UInt64(round), failRate: 0.25)
            let store = RecordStore(adapter: share, hlc: HLC(device: "chaos\(round)"))
            var lastOk: String? = nil
            for i in 0..<40 {
                if i % 2 == 0 {
                    if let res = try? await store.put(col, "f1_x", ["n": i]), case .written(let rec) = res { lastOk = rec["hlc"] as? String }
                } else {
                    do {
                        let got = try await store.get(col, "f1_x")
                        if let want = lastOk { XCTAssertGreaterThanOrEqual(HLC.compare(got?["hlc"] as? String, want), 0, "round \(round) step \(i)") }
                        if let g = got { XCTAssertNotNil(RecordCodec.decode(RecordCodec.encode(g)), "a damaged record was answered") }
                    } catch { /* an error is fine; an older answer is not */ }
                }
            }
        }
    }
    func testAReadErrorIsNotAnsweredWithAnOlderVersion() async throws {
        let share = Rigged(MemView(MemShare())), store = RecordStore(adapter: share, hlc: HLC(device: "tv1"))
        _ = try await store.put(col, "k", ["n": 1])
        guard case .written(let newest) = try await store.put(col, "k", ["n": 2]), let h = newest["hlc"] as? String else { return XCTFail("not written") }
        share.set(failing: h)
        do { _ = try await store.get(col, "k"); XCTFail("an older version was answered while the newest could not be read") } catch {}
        do { _ = try await store.getAll(col); XCTFail("getAll answered an older version") } catch {}
        share.set(failing: nil, gone: h)   // removed meanwhile (compaction elsewhere): the one before it is right
        let got = try await store.get(col, "k")
        XCTAssertEqual(ProgressRules.int64(got?["n"]), 1)
    }
    func testGetAllRereadsOnlyWhatChangedAndAFewAtATime() async throws {
        let share = Rigged(MemView(MemShare())), store = RecordStore(adapter: share, hlc: HLC(device: "tv1"))
        for i in 0..<30 { _ = try await store.put(col, "f1_\(i)", ["n": i]) }
        share.resetCounters()
        let all = try await store.getAll(col)
        XCTAssertEqual(all.count, 30); XCTAssertEqual(share.reads, 30)
        XCTAssertLessThanOrEqual(share.maxInFlight, 6); XCTAssertGreaterThan(share.maxInFlight, 1)
        _ = try await store.put(col, "f1_3", ["n": 333])
        share.resetCounters()
        let again = try await store.getAll(col, known: all)
        XCTAssertEqual(share.reads, 1, "only the record that changed is read again")
        XCTAssertEqual(again.count, 30); XCTAssertEqual(ProgressRules.int64(again["f1_3"]?["n"]), 333)
    }
    func testCompactKeepsTheNewestAndWaitsWhileBusy() async throws {
        let store = RecordStore(adapter: MemView(MemShare()), hlc: HLC(device: "tv1"))
        for i in 0..<10 { _ = try await store.put(col, "f1_a", ["n": i]) }
        let busyUntil = Date().addingTimeInterval(0.3), t0 = Date()
        let n = try await store.compact(col, busy: { Date() < busyUntil }, waitMs: 50)
        XCTAssertEqual(n, 6)
        XCTAssertGreaterThanOrEqual(Date().timeIntervalSince(t0), 0.25, "it waited while busy")
        let got = try await store.get(col, "f1_a")
        XCTAssertEqual(ProgressRules.int64(got?["n"]), 9)
        let idx = try await store.index(col)
        XCTAssertEqual(idx["f1_a"]?.count, RecordStore.keep)
    }

    // MARK: progress
    func testProgressOnAFlakyShareEndsWithTheLastPosition() async throws {
        var r = Rng(Fz.seed &+ 20)
        for round in 0..<30 {
            let view = MemView(MemShare()), clock = ClockBox(1_795_300_000_000)
            let store = RecordStore(adapter: view, hlc: HLC(device: "ios\(round)", now: { clock.t }))
            let s = try ProgressSession(store: store, profileId: "aaaa1111", itemId: "f1_x", durationMs: 1_440_000, now: { clock.t })
            _ = try? await s.start()
            for _ in 0..<40 {
                clock.t += Int64(r.int(15_000))
                view.online = !r.chance(0.3)
                if r.chance(0.1) { view.truncateNext = true }
                let pos = Int64(r.int(1_400_000))
                switch r.int(6) {
                case 0: _ = try? await s.tick(pos)
                case 1: _ = try? await s.pause(pos)
                case 2: _ = try? await s.seeked(pos)
                case 3: _ = try? await s.refresh()
                case 4: _ = try? await s.flush()
                default: _ = try? await s.background(pos)
                }
            }
            view.online = true; view.truncateNext = false; clock.t += 1000
            _ = try? await s.pause(654_321)
            var tries = 0
            while s.state.waitingToSync && tries < 5 { _ = try? await s.flush(); tries += 1 }
            XCTAssertFalse(s.state.superseded, "round \(round): its own records never overtake it")
            let got = try await store.get(s.collection, "f1_x")
            XCTAssertEqual(ProgressRules.int64(got?["positionMs"]), 654_321, "round \(round)")
        }
    }
    func testOfflineViewingIsSavedWhenTheShareReturnsButNeverOverAnotherDevice() async throws {
        let share = MemShare(), clock = ClockBox(1_795_400_000_000)
        let tvView = MemView(share), padView = MemView(share)
        let tvStore = RecordStore(adapter: tvView, hlc: HLC(device: "ios", now: { clock.t }))
        let padStore = RecordStore(adapter: padView, hlc: HLC(device: "ipad", now: { clock.t }))
        func session(_ st: RecordStore) throws -> ProgressSession { try ProgressSession(store: st, profileId: "abcd1234", itemId: "f1_ep", durationMs: 1_500_000, now: { clock.t }) }
        // yesterday on the phone: stopped at 1 min
        let a = try session(tvStore); _ = try await a.start(); clock.t += 60_000; _ = try await a.stop(60_000)
        // today the stick does not answer when the episode starts; the viewer watches to 20 min, then the stick is back
        clock.t += 3_600_000; tvView.online = false
        let b = try session(tvStore); _ = try? await b.start()
        for t in 0..<10 { clock.t += 120_000; _ = try? await b.tick(60_000 + Int64(t) * 120_000) }
        _ = try? await b.stop(1_200_000)
        clock.t += 60_000; tvView.online = true; _ = try await b.flush()
        let got = try await tvStore.get("progress/abcd1234", "f1_ep")
        XCTAssertEqual(ProgressRules.int64(got?["positionMs"]), 1_200_000, "the offline viewing is kept")
        // the same, but the iPad watched further meanwhile: the phone's queued save must not overwrite it
        clock.t += 3_600_000; tvView.online = false
        let c = try session(tvStore); _ = try? await c.start()
        clock.t += 60_000; let d = try session(padStore); _ = try await d.start(); _ = try await d.stop(1_400_000)
        clock.t += 120_000; _ = try? await c.stop(300_000)
        clock.t += 60_000; tvView.online = true; _ = try await c.flush()
        let after = try await tvStore.get("progress/abcd1234", "f1_ep")
        XCTAssertEqual(ProgressRules.int64(after?["positionMs"]), 1_400_000, "the iPad's newer position stays")
        XCTAssertTrue(c.state.superseded, "the phone's session knows it was overtaken")
    }
    /// User, 2026-12-10: E18 stopped at 3:32 on the tablet while the stick did not answer; E19 then played to 15:23 on the TV;
    /// the tablet opened later, delivered its leftover, and Continue watching offered E18. Same case as core/test/core.test.js.
    func testALeftoverDeliveredLateDoesNotCountAsPlayedLast() async throws {
        let share = MemShare(), clock = ClockBox(1_795_300_000_000), tab = MemView(share), tv = MemView(share)
        let tabStore = RecordStore(adapter: tab, hlc: HLC(device: "ipad", now: { clock.t }))
        let tvStore = RecordStore(adapter: tv, hlc: HLC(device: "tv", now: { clock.t }))
        let s18 = try ProgressSession(store: tabStore, profileId: "abcd1234", itemId: "e18", durationMs: 2_600_000, now: { clock.t })
        _ = try await s18.start(); clock.t += 200_000; _ = try await s18.tick(200_000)
        clock.t += 12_000; tab.online = false; _ = try? await s18.stop(212_000)
        let leftover = s18.pending
        XCTAssertEqual(leftover.count, 1, "the stop is queued")
        clock.t += 3_600_000
        let s19 = try ProgressSession(store: tvStore, profileId: "abcd1234", itemId: "e19", durationMs: 2_600_000, now: { clock.t })
        _ = try await s19.start(); clock.t += 923_000; _ = try await s19.stop(923_000)
        clock.t += 600_000; tab.online = true
        let restored = try ProgressSession(store: tabStore, profileId: "abcd1234", itemId: "e18", sessionId: s18.sessionId, now: { clock.t })
        restored.restoreQueue(leftover, observed: s18.observed)
        let written = try await restored.flush()
        XCTAssertTrue(written, "the spot in E18 is still kept")
        let all = try await tabStore.getAll("progress/abcd1234")
        XCTAssertEqual(ProgressRules.int64(all["e18"]?["positionMs"]), 212_000)
        XCTAssertGreaterThanOrEqual((HLC.parse(all["e18"]?["hlc"] as? String ?? "")?.wall ?? 0) - ProgressRules.int64(all["e18"]?["at"]), 3_600_000, "it keeps when it was made")
        let next: (String) -> String? = { ["e17": "e18", "e18": "e19", "e19": "e20"][$0] }
        let row = ProgressSession.continueWatching(all, limit: 20, groupOf: { _ in "show:dh" }, nextOf: next)
        XCTAssertEqual(row.map { $0["itemId"] as? String ?? "" }, ["e19"], "E19 was played last")
        XCTAssertEqual(ProgressRules.playedAt(["hlc": "001795300000123-0000-tv"]), 1_795_300_000_123)
        XCTAssertEqual(ProgressRules.playedAt(["hlc": "001795300000123-0000-tv", "late": Int64(123)]), 1_795_300_000_000)
        XCTAssertEqual(ProgressRules.playedAt(["hlc": "001795300000123-0000-tv", "at": Int64(1_795_300_000_100)]), 1_795_300_000_100)
        XCTAssertEqual(ProgressRules.playedAt(["hlc": "001795300000123-0000-tv", "at": Int64(1_795_300_009_999)]), 1_795_300_000_123, "never after its version name")
        XCTAssertEqual(ProgressRules.playedAt(["hlc": "001795300000123-0000-tv", "late": "x", "at": Int64(-5)]), 1_795_300_000_123, "damaged values are ignored")
        XCTAssertEqual(ProgressRules.playedAt(["hlc": "001795300000123-0000-tv", "at": true]), 1_795_300_000_123, "a bool is not a time")
    }
    /// The tablet read a record from a TV whose clock is an hour ahead, so its version clock stays there for an hour: an
    /// on-time E18 and a late E19 must still come out E19 first (core/test/core.test.js, same case).
    func testALateSaveSortsRightWhenAnotherDevicesClockIsAhead() async throws {
        let share = MemShare(), clock = ClockBox(1_795_300_000_000), tab = MemView(share)
        let hlc = HLC(device: "ipad", now: { clock.t }), store = RecordStore(adapter: tab, hlc: hlc)
        hlc.observe(HLC.format(clock.t + 3_600_000, 0, "tv"))
        XCTAssertEqual(hlc.peek(), clock.t + 3_600_000)
        let s18 = try ProgressSession(store: store, profileId: "abcd1234", itemId: "e18", durationMs: 2_600_000, now: { clock.t })
        _ = try await s18.start(); clock.t += 100_000; _ = try await s18.stop(100_000)
        clock.t += 600_000
        let s19 = try ProgressSession(store: store, profileId: "abcd1234", itemId: "e19", durationMs: 2_600_000, now: { clock.t })
        _ = try await s19.start(); clock.t += 300_000; tab.online = false; _ = try? await s19.stop(300_000)
        clock.t += 30_000; tab.online = true; _ = try await s19.flush()
        let all = try await store.getAll("progress/abcd1234")
        XCTAssertEqual(ProgressSession.continueWatching(all, limit: 20, groupOf: { _ in "show:dh" }, nextOf: { _ in nil }).map { $0["itemId"] as? String ?? "" }, ["e19"])
    }
    /// A leftover queued by an older version (no "at") says how long it waited.
    func testAnOldLeftoverSaysHowLongItWaited() async throws {
        let share = MemShare(), clock = ClockBox(1_795_300_000_000), view = MemView(share)
        let store = RecordStore(adapter: view, hlc: HLC(device: "ipad", now: { clock.t }))
        clock.t += 600_000
        let body: Record = ["profileId": "abcd1234", "itemId": "e18", "positionMs": Int64(212_000), "durationMs": Int64(2_600_000), "event": "stop",
                            "watched": false, "sessionId": "old", "basis": ""]
        let left = try ProgressSession(store: store, profileId: "abcd1234", itemId: "e18", sessionId: "old", now: { clock.t })
        left.restoreQueue([(body, clock.t - 500_000)], observed: "")
        _ = try await left.flush()
        let r = try await store.get("progress/abcd1234", "e18")
        XCTAssertEqual(ProgressRules.int64(r?["late"]), 500_000)
        XCTAssertNil(r?["at"])
        XCTAssertLessThanOrEqual(ProgressRules.playedAt(r ?? [:]), clock.t - 500_000)
    }
    func testALeftoverFromAnEarlierRunNeverOverwritesALaterSaveOfTheSameDevice() async throws {
        let share = MemShare(), clock = ClockBox(1_795_400_000_000), view = MemView(share)
        let store = RecordStore(adapter: view, hlc: HLC(device: "ios", now: { clock.t }))
        // a save queued yesterday that never reached the stick (the app was closed)
        let old = try ProgressSession(store: store, profileId: "abcd1234", itemId: "f1_ep", durationMs: 1_500_000, now: { clock.t })
        view.online = false; _ = try? await old.stop(100_000); view.online = true
        let leftover = old.pending
        // today, on the same phone, the episode was watched to 10 min and saved
        clock.t += 86_400_000
        let today = try ProgressSession(store: store, profileId: "abcd1234", itemId: "f1_ep", durationMs: 1_500_000, now: { clock.t })
        _ = try await today.start(); _ = try await today.stop(600_000)
        // the app now flushes yesterday's leftover: it is older than today's save, so it must lose
        clock.t += 1000
        let restored = try ProgressSession(store: store, profileId: "abcd1234", itemId: "f1_ep", sessionId: old.sessionId, now: { clock.t })
        restored.restoreQueue(leftover, observed: "")
        _ = try? await restored.flush()
        let got = try await store.get("progress/abcd1234", "f1_ep")
        XCTAssertEqual(ProgressRules.int64(got?["positionMs"]), 600_000)
    }
}

/// Run with the thread sanitizer in CI (swift test --sanitize=thread --filter ConcurrencyTests): the player saves from
/// several tasks at once (time ticks, pause, seek, coming back from the background), and the regex cache and the
/// clock are shared by every thread.
final class ConcurrencyTests: XCTestCase {
    func testManySavesFromManyTasksAtOnce() async throws {
        let store = RecordStore(adapter: Rigged(MemView(MemShare())), hlc: HLC(device: "ios1"))
        let s = try ProgressSession(store: store, profileId: "aaaa1111", itemId: "f1_x", durationMs: 1_440_000)
        _ = try await s.start()
        await withTaskGroup(of: Void.self) { g in
            for w in 0..<8 {
                g.addTask {
                    for i in 0..<30 {
                        let pos = Int64(w * 1000 + i)
                        switch i % 6 {
                        case 0: _ = try? await s.tick(pos)
                        case 1: _ = try? await s.pause(pos)
                        case 2: _ = try? await s.seeked(pos)
                        case 3: _ = try? await s.refresh()
                        case 4: _ = try? await s.flush()
                        default: s.durationMs = 1_440_000 + Int64(i); _ = s.state; _ = s.observed; _ = s.pending.count
                        }
                    }
                }
            }
        }
        _ = try await s.stop(777)
        XCTAssertFalse(s.state.waitingToSync)
        let got = try await store.get(s.collection, "f1_x")
        XCTAssertEqual(ProgressRules.int64(got?["positionMs"]), 777)
    }
    func testClockAndNameParsingFromManyThreads() async {
        let clock = HLC(device: "ios1")
        let stamps = await withTaskGroup(of: [String].self, returning: [String].self) { g in
            for t in 0..<8 {
                g.addTask {
                    var out = [String]()
                    for i in 0..<200 {
                        out.append(clock.tick())
                        if i % 20 == 0 { _ = Naming.parse("Seriale/Serial \(t)/Season 1/Serial \(t).S01E0\(i % 9 + 1).mkv") }
                    }
                    return out
                }
            }
            var all = [String](); for await x in g { all += x }; return all
        }
        XCTAssertEqual(Set(stamps).count, stamps.count, "every save gets its own clock value")
    }
}
