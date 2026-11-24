import XCTest
@testable import HouseholdCore

/// Same cases as core/test/core.test.js "continue watching: one card per series".
final class ContinueWatchingTests: XCTestCase {
    func testOneCardPerSeries() {
        func h(_ n: Int) -> String { "00179530000000\(n)-0000-tv" }
        func r(_ id: String, _ pos: Int64, _ watched: Bool, _ n: Int) -> Record {
            ["itemId": id, "positionMs": pos, "durationMs": Int64(1_400_000), "watched": watched, "hlc": h(n)]
        }
        let recs: [String: Record] = ["e1": r("e1", 600_000, false, 1), "e2": r("e2", 300_000, false, 3), "e3": r("e3", 900_000, true, 5),
                                      "e4": r("e4", 1000, false, 6), "m1": r("m1", 500_000, false, 2), "a1": r("a1", 200_000, false, 4),
                                      "gone": r("gone", 200_000, false, 7)]
        let title = ["e1": "show:bleach", "e2": "show:bleach", "e3": "show:bleach", "e4": "show:bleach", "m1": "movie:matrix", "a1": "anime:fairy tail"]
        let ids = { (l: [Record]) in l.map { $0["itemId"] as? String ?? "" } }
        XCTAssertEqual(ids(ProgressSession.continueWatching(recs, limit: 20, groupOf: { title[$0] })), ["a1", "e2", "m1"])
        XCTAssertEqual(ids(ProgressSession.continueWatching(recs, limit: 2, groupOf: { title[$0] })), ["a1", "e2"])
        XCTAssertEqual(ids(ProgressSession.continueWatching(recs, limit: 20)), ["gone", "a1", "e2", "m1", "e1"])
        // "Scoate din Continuă vizionarea": the series' newest record is hidden, so its older open episode stays out too
        var hid = recs; hid["e2"]?["hidden"] = true
        XCTAssertEqual(ids(ProgressSession.continueWatching(hid, limit: 20, groupOf: { title[$0] })), ["a1", "m1"])
        XCTAssertEqual(ids(ProgressSession.continueWatching(hid, limit: 20)), ["gone", "a1", "m1", "e1"])
        var title2 = title; title2["e5"] = "show:bleach"; hid["e5"] = r("e5", 400_000, false, 8)
        XCTAssertEqual(ids(ProgressSession.continueWatching(hid, limit: 20, groupOf: { title2[$0] })), ["e5", "a1", "m1"])
    }
}
