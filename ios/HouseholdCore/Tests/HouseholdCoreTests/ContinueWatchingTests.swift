import XCTest
@testable import HouseholdCore

/// Same cases as core/test/core.test.js "continue watching: one card per series".
final class ContinueWatchingTests: XCTestCase {
    func h(_ n: Int) -> String { "00179530000000\(n)-0000-tv" }
    func r(_ id: String, _ pos: Int64, _ watched: Bool, _ n: Int, dur: Int64 = 1_400_000) -> Record {
        ["itemId": id, "positionMs": pos, "durationMs": dur, "watched": watched, "hlc": h(n)]
    }
    func testOneCardPerSeries() {
        let recs: [String: Record] = ["e1": r("e1", 600_000, false, 1), "e2": r("e2", 300_000, false, 3), "e3": r("e3", 900_000, true, 5),
                                      "e4": r("e4", 1000, false, 6), "m1": r("m1", 500_000, false, 2), "a1": r("a1", 200_000, false, 4),
                                      "gone": r("gone", 200_000, false, 7)]
        var title = ["e1": "show:bleach", "e2": "show:bleach", "e3": "show:bleach", "e4": "show:bleach", "m1": "movie:matrix", "a1": "anime:fairy tail"]
        let ids = { (l: [Record]) in l.map { $0["itemId"] as? String ?? "" } }
        let order = ["e1", "e2", "e3", "e4", "e5", "e6"]
        let next: (String) -> String? = { id in order.firstIndex(of: id).flatMap { $0 < order.count - 1 ? order[$0 + 1] : nil } }
        // e3 was finished last (e4 only opened): the series offers e4, not the older unfinished e1/e2
        let row = ProgressSession.continueWatching(recs, limit: 20, groupOf: { title[$0] }, nextOf: next)
        XCTAssertEqual(ids(row), ["e4", "a1", "m1"])
        XCTAssertEqual(row[0]["upNext"] as? Bool, true)
        XCTAssertEqual(row[0]["positionMs"] as? Int64, 1000, "the next one keeps its spot")
        XCTAssertEqual(row[0]["hlc"] as? String, h(5), "and sorts by the finished one")
        XCTAssertEqual(ids(ProgressSession.continueWatching(recs, limit: 1, groupOf: { title[$0] }, nextOf: next)), ["e4"])
        XCTAssertEqual(ids(ProgressSession.continueWatching(recs, limit: 20, groupOf: { title[$0] })), ["a1", "m1"], "no nextOf: a finished series has no card")
        XCTAssertEqual(ids(ProgressSession.continueWatching(recs, limit: 20, groupOf: { title[$0] }, nextOf: { _ in nil })), ["a1", "m1"])
        // watched again after a later one: the first one not watched yet (e4 seen already → e5); none left: no card
        var w4 = recs; w4["e4"] = r("e4", 1000, true, 4)
        XCTAssertEqual(ids(ProgressSession.continueWatching(w4, limit: 20, groupOf: { title[$0] }, nextOf: next)), ["e5", "a1", "m1"])
        var w6 = w4; w6["e5"] = r("e5", 0, true, 1, dur: 1); w6["e6"] = r("e6", 0, true, 1, dur: 1)
        XCTAssertEqual(ids(ProgressSession.continueWatching(w6, limit: 20, groupOf: { title[$0] }, nextOf: next)), ["a1", "m1"])
        // an older episode watched again partway after a newer one: the one played last
        var back = recs; back["e1"] = r("e1", 600_000, false, 9)
        XCTAssertEqual(ids(ProgressSession.continueWatching(back, limit: 20, groupOf: { title[$0] }, nextOf: next)), ["e1", "a1", "m1"])
        XCTAssertEqual(ids(ProgressSession.continueWatching(["e4": recs["e4"]!], limit: 20, groupOf: { title[$0] }, nextOf: next)), [])
        XCTAssertEqual(ids(ProgressSession.continueWatching(recs, limit: 20)), ["gone", "a1", "e2", "m1", "e1"], "without groupOf: every open item")
        // "Scoate din Continuă vizionarea": the series' newest record is hidden, so its older open episode stays out too
        var hid = recs; hid["e2"]?["hidden"] = true; hid["e3"] = r("e3", 900_000, true, 1); hid["e4"] = r("e4", 1000, false, 1)
        XCTAssertEqual(ids(ProgressSession.continueWatching(hid, limit: 20, groupOf: { title[$0] }, nextOf: next)), ["a1", "m1"])
        XCTAssertEqual(ids(ProgressSession.continueWatching(hid, limit: 20)), ["gone", "a1", "m1", "e1"])
        // the next-episode card hidden: the hide record (spot 0) is the newest and keeps the series out
        var hn = recs; hn["e4"] = ["itemId": "e4", "positionMs": Int64(0), "durationMs": Int64(1_400_000), "watched": false, "hidden": true, "hlc": h(7)]
        XCTAssertEqual(ids(ProgressSession.continueWatching(hn, limit: 20, groupOf: { title[$0] }, nextOf: next)), ["a1", "m1"])
        // playing another episode afterwards brings the series back with that one
        title["e5"] = "show:bleach"; hid["e5"] = r("e5", 400_000, false, 8)
        XCTAssertEqual(ids(ProgressSession.continueWatching(hid, limit: 20, groupOf: { title[$0] }, nextOf: next)), ["e5", "a1", "m1"])
    }
}
