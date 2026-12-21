import XCTest
import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
@testable import HouseholdCore

final class DownloadsTests: XCTestCase {
    private func file(_ season: Int, _ ep: Int, tag: String = "") -> MediaFile {
        MediaFile(itemId: "f1_s\(season)e\(ep)\(tag)", path: "Seriale/Serial/Season \(season)/Serial.S0\(season)E0\(ep)\(tag).mkv", size: 100)
    }
    func testPlanTakesTheNextUnseenEpisodes() throws {
        let files = [file(1, 1), file(1, 2), file(1, 2, tag: ".720p"), file(1, 3), file(1, 4), file(2, 1), file(2, 2)]
        let list = try XCTUnwrap(Library(files: files).titles.values.first).entries
        XCTAssertEqual(list.count, 7)
        let e2 = try XCTUnwrap(list.first { $0.id == "f1_s1e2" })
        XCTAssertEqual(DownloadPlan.next(list, from: e2, count: 3, skip: { _ in false }).map { $0.id }, ["f1_s1e2", "f1_s1e3", "f1_s1e4"])
        XCTAssertEqual(DownloadPlan.next(list, from: e2, count: 3, skip: { $0.id == "f1_s1e3" }).map { $0.id }, ["f1_s1e2", "f1_s1e4", "f1_s2e1"])
        XCTAssertEqual(DownloadPlan.next(list, from: e2, count: nil, sameSeason: true, skip: { _ in false }).map { $0.id }, ["f1_s1e2", "f1_s1e3", "f1_s1e4"])
        XCTAssertEqual(DownloadPlan.next(list, from: e2, count: 0, skip: { _ in false }).count, 0)
        XCTAssertTrue(DownloadPlan.fits(1_000_000_000, free: 1_600_000_000))
        XCTAssertFalse(DownloadPlan.fits(1_200_000_000, free: 1_600_000_000))
    }

    // MARK: a viewing without the stick
    /// Half an episode seen on the TV, downloaded, the rest watched on the train: the spot must reach the stick at home.
    func testRoadViewingContinuesATvRecordAndReachesTheStick() async throws {
        let share = MemShare(), clock = ClockBox(1_795_400_000_000)
        let tv = RecordStore(adapter: MemView(share), hlc: HLC(device: "tv", now: { clock.t }))
        let col = "progress/abcd1234"
        let a = try ProgressSession(store: tv, profileId: "abcd1234", itemId: "f1_ep", durationMs: 1_500_000, now: { clock.t })
        _ = try await a.start(); clock.t += 600_000; _ = try await a.stop(600_000)
        let homeStore = RecordStore(adapter: MemView(share), hlc: HLC(device: "ios", now: { clock.t }))
        let known = try await homeStore.get(col, "f1_ep")   // read by the phone at home

        func road(_ waiting: WaitingSave?, to pos: Int64) async throws -> WaitingSave {
            clock.t += 3_600_000
            let off = RecordStore(adapter: OfflineShare(), hlc: HLC(device: "ios", now: { clock.t }))
            let s = try ProgressSession(store: off, profileId: "abcd1234", itemId: "f1_ep", durationMs: 1_500_000, now: { clock.t })
            var kept: WaitingSave?
            s.persistQueue = { list, obs in kept = list.last.map { WaitingSave(body: $0.body, createdAt: $0.createdAt, observed: obs) } }
            s.startOffline(observed: OfflineProgress.observed(known: known, waiting: waiting))
            _ = try? await s.stop(pos)
            return try XCTUnwrap(kept)
        }
        func deliver(_ w: WaitingSave) async throws -> Bool {
            let s = try ProgressSession(store: homeStore, profileId: "abcd1234", itemId: "f1_ep", sessionId: w.body["sessionId"] as? String, now: { clock.t })
            s.restoreQueue([(w.body, w.createdAt)], observed: w.observed, byPlayTime: true)
            return try await s.flush()
        }
        let first = try await road(nil, to: 900_000)
        let shown = OfflineProgress.overlay(["f1_ep": known!], waiting: [first], device: "ios")
        XCTAssertEqual(ProgressRules.resumePoint(shown["f1_ep"]), 900_000)
        XCTAssertEqual(OfflineProgress.observed(known: shown["f1_ep"], waiting: nil), known?["hlc"] as? String, "never the phone's own label")
        let second = try await road(first, to: 1_200_000)   // the way back
        clock.t += 3_600_000
        let ok = try await deliver(second)
        XCTAssertTrue(ok)
        var got = try await homeStore.get(col, "f1_ep")
        XCTAssertEqual(ProgressRules.int64(got?["positionMs"]), 1_200_000)

        // the TV watched it to the end during the next trip: the phone's save must not replace that
        let third = try await road(second, to: 1_250_000)
        clock.t += 60_000
        let b = try ProgressSession(store: tv, profileId: "abcd1234", itemId: "f1_ep", durationMs: 1_500_000, now: { clock.t })
        _ = try await b.start(); _ = try await b.complete()
        let refused = try await deliver(third)
        XCTAssertFalse(refused)
        got = try await homeStore.get(col, "f1_ep")
        XCTAssertEqual(got?["watched"] as? Bool, true)
        XCTAssertEqual(OfflineProgress.overlay(["f1_ep": got!], waiting: [third], device: "ios")["f1_ep"]?["watched"] as? Bool, true)
    }
    /// The TV played a bit of it after the phone last read the stick, but before the trip: the trip was later, so it counts.
    func testRoadViewingWinsOverAnEarlierTvRecordThePhoneNeverSaw() async throws {
        let share = MemShare(), clock = ClockBox(1_795_400_000_000), col = "progress/abcd1234"
        let tv = RecordStore(adapter: MemView(share), hlc: HLC(device: "tv", now: { clock.t }))
        let a = try ProgressSession(store: tv, profileId: "abcd1234", itemId: "f1_ep", durationMs: 1_500_000, now: { clock.t })
        _ = try await a.start(); clock.t += 600_000; _ = try await a.stop(600_000)
        clock.t += 40_000_000
        let off = RecordStore(adapter: OfflineShare(), hlc: HLC(device: "ios", now: { clock.t }))
        let s = try ProgressSession(store: off, profileId: "abcd1234", itemId: "f1_ep", durationMs: 1_500_000, now: { clock.t })
        var kept: WaitingSave?
        s.persistQueue = { list, obs in kept = list.last.map { WaitingSave(body: $0.body, createdAt: $0.createdAt, observed: obs) } }
        s.startOffline(observed: "")
        _ = try? await s.complete()
        let w = try XCTUnwrap(kept)
        clock.t += 3_600_000
        let home = RecordStore(adapter: MemView(share), hlc: HLC(device: "ios", now: { clock.t }))
        let stick = try await home.get(col, "f1_ep")
        XCTAssertEqual(OfflineProgress.overlay(["f1_ep": stick!], waiting: [w], device: "ios")["f1_ep"]?["watched"] as? Bool, true)
        let d = try ProgressSession(store: home, profileId: "abcd1234", itemId: "f1_ep", sessionId: w.body["sessionId"] as? String, now: { clock.t })
        d.restoreQueue([(w.body, w.createdAt)], observed: w.observed, byPlayTime: true)
        let ok = try await d.flush()
        XCTAssertTrue(ok)
        // played again at home on this same phone: the old waiting save is not shown over it
        var later: Record = ["itemId": "f1_ep", "positionMs": 300_000, "durationMs": 1_500_000, "watched": false]
        later["hlc"] = HLC.format(clock.t + 5_000, 0, "ios"); later["at"] = clock.t + 5_000
        XCTAssertEqual(ProgressRules.resumePoint(OfflineProgress.overlay(["f1_ep": later], waiting: [w], device: "ios")["f1_ep"]), 300_000)
        let got = try await home.get(col, "f1_ep")
        XCTAssertEqual(got?["watched"] as? Bool, true)
    }

    // MARK: the media server
    /// A small media server: folder id → (folders, items).
    private struct Server {
        var folders: [String: [(id: String, title: String)]] = [:], items: [String: [(title: String, size: Int64, url: String)]] = [:]
        func answer(_ r: URLRequest, page: Int = 200) throws -> Data {
            let body = String(decoding: r.httpBody ?? Data(), as: UTF8.self)
            func tag(_ n: String) -> String { body.components(separatedBy: "<\(n)>").last!.components(separatedBy: "</\(n)>").first! }
            let id = tag("ObjectID"), start = Int(tag("StartingIndex"))!
            var all = (folders[id] ?? []).map { "<container id=\"\($0.id)\"><dc:title>\($0.title)</dc:title></container>" }
            all += (items[id] ?? []).map { "<item id=\"x\"><dc:title>\($0.title)</dc:title><upnp:class>object.item.videoItem</upnp:class><res size=\"\($0.size)\" protocolInfo=\"http-get:*:video/x-matroska:*\">\($0.url)</res></item>" }
            let part = all.dropFirst(start).prefix(page)
            let didl = "<DIDL-Lite xmlns:dc=\"d\" xmlns:upnp=\"u\">\(part.joined())</DIDL-Lite>".replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;").replacingOccurrences(of: ">", with: "&gt;")
            return Data("<s:Envelope><s:Body><u:BrowseResponse><Result>\(didl)</Result><NumberReturned>\(part.count)</NumberReturned><TotalMatches>\(all.count)</TotalMatches></u:BrowseResponse></s:Body></s:Envelope>".utf8)
        }
    }
    private let desc = DlnaServer(location: "http://192.168.0.1:8200/rootDesc.xml", friendlyName: nil, controlURL: "http://192.168.0.1:8200/ctl", serviceType: DLNA.cds)

    func testFinderReadsPagesPrefersTheNameAndSkipsMusic() async throws {
        var s = Server()
        s.folders["0"] = [("1", "Music"), ("64", "Browse Folders"), ("2", "Video")]
        s.folders["2"] = [("2$8", "All Video")]
        s.items["2$8"] = (0..<450).map { ("Film \($0)", Int64(1000 + $0), "http://192.168.0.1:8200/MediaItems/\($0).mkv") } + [("Alt nume", 1440, "http://192.168.0.1:8200/MediaItems/999.mkv")]
        var asked = [String]()
        let out = try await DlnaFinder.find([.init(id: "a", size: 1440, name: "Film 440.mkv"), .init(id: "b", size: 1003, name: "Film 3.mkv")], on: desc) { r in
            asked.append(String(decoding: r.httpBody ?? Data(), as: UTF8.self)); return try s.answer(r)
        }
        XCTAssertEqual(out["a"]?.first, "http://192.168.0.1:8200/MediaItems/440.mkv")
        XCTAssertEqual(out["b"], ["http://192.168.0.1:8200/MediaItems/3.mkv"])
        XCTAssertFalse(asked.contains { $0.contains("<ObjectID>1</ObjectID>") }, "music is not looked through")
        XCTAssertLessThanOrEqual(asked.count, 5)
    }
    func testFinderEndsOnLoopsAndMissingFiles() async throws {
        var s = Server()
        s.folders["0"] = [("a", "A")]; s.folders["a"] = [("0", "Up"), ("a", "Self"), ("b", "B")]
        let out = try await DlnaFinder.find([.init(id: "x", size: 5, name: "x.mkv")], on: desc) { try s.answer($0) }
        XCTAssertTrue(out.isEmpty)
        var n = 0
        _ = try await DlnaFinder.find([.init(id: "x", size: 5, name: "x.mkv")], on: desc, maxRequests: 20) { r in   // a server that never runs out of folders
            n += 1; var t = Server(); let id = String(decoding: r.httpBody!, as: UTF8.self).components(separatedBy: "<ObjectID>")[1].components(separatedBy: "<")[0]
            t.folders[id] = [("n\(n)", "N")]; return try t.answer(r)
        }
        XCTAssertEqual(n, 20)
        do { _ = try await DlnaFinder.find([.init(id: "x", size: 5, name: "x")], on: desc) { _ in throw CoreError.offline("x") }; XCTFail("a dead server must throw") } catch {}
    }
}
