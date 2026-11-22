import XCTest
@testable import HouseholdCore

/// Intro / end-credits times: same cases as core/test/skips.test.js, so the iPhone and the TVs agree.
final class SkipsTests: XCTestCase {
    func ch(_ s: Int64, _ n: String, _ e: Int64? = nil) -> Skips.Chapter { Skips.Chapter(start: s, end: e, name: n) }

    func testChapters() {
        let c = [ch(0, "Prologue", 5000), ch(95000, "Opening", 185000), ch(185000, "Part A", 1290000), ch(1290000, "Ending", 1380000), ch(1380000, "Preview")]
        let r = Skips.fromChapters(c, durationMs: 1420000)
        XCTAssertEqual(r.intro?.0, 95000); XCTAssertEqual(r.intro?.1, 185000); XCTAssertEqual(r.credits, 1290000)
        let plain = Skips.fromChapters([ch(0, "Chapter 1"), ch(600000, "Chapter 2")], durationMs: 1420000)
        XCTAssertNil(plain.intro); XCTAssertNil(plain.credits)
        XCTAssertEqual(Skips.fromChapters([ch(0, "Intro"), ch(30000, "Episode"), ch(2500000, "Credits")], durationMs: 2600000).intro?.1, 30000)
        let pv = Skips.fromChapters([ch(10000, "OP"), ch(100000, "A"), ch(1300000, "Next Episode Preview")], durationMs: 1400000)
        XCTAssertEqual(pv.intro?.0, 10000); XCTAssertEqual(pv.credits, 1300000)
        XCTAssertNil(Skips.fromChapters([ch(0, "Opening"), ch(900000, "Rest")], durationMs: 1400000).intro, "a 15-minute opening is not an intro")
    }

    func testAniskip() {
        let json: [String: Any] = ["found": true, "results": [
            ["interval": ["startTime": 88.5, "endTime": 178.5], "skipType": "op", "episodeLength": 1420.1],
            ["interval": ["startTime": 60, "endTime": 150], "skipType": "op", "episodeLength": 1600],
            ["interval": ["startTime": 1290.2, "endTime": 1380], "skipType": "mixed-ed", "episodeLength": 1421],
            ["interval": ["startTime": 3, "endTime": 1], "skipType": "op", "episodeLength": 1420],
            ["interval": ["startTime": 1, "endTime": 9], "skipType": "recap", "episodeLength": 1420]]]
        let list = Skips.parseAniskip(json)
        XCTAssertEqual(list, [.init(type: "op", start: 88500, end: 178500, length: 1420100), .init(type: "op", start: 60000, end: 150000, length: 1600000),
                              .init(type: "ed", start: 1290200, end: 1380000, length: 1421000)])
        let a = Skips.fromAniskip(list, durationMs: 1419000)
        XCTAssertEqual(a.intro?.0, 88500); XCTAssertEqual(a.credits, 1290200)
        XCTAssertEqual(Skips.fromAniskip(list, durationMs: 1610000).intro?.0, 60000)
        XCTAssertNil(Skips.fromAniskip(list, durationMs: 2700000).intro)
        XCTAssertTrue(Skips.aniskipURL(malId: 6702, episode: 12).absoluteString.contains("skip-times/6702/12?types=op&types=ed"))
        let order = ["s1e1", "s1e2", "s2e1", "s2e2"]
        func p(_ s: Int?, _ e: Int?, _ a: Int? = nil) -> ParsedName { ParsedName(kind: "show", title: "x", season: s, episodes: e.map { [$0] }, absolute: a) }
        XCTAssertEqual(Skips.aniskipEpisode(malId: 269, episodeCount: 366, absoluteOrder: order, parsed: p(nil, nil, 12)), 12)
        XCTAssertEqual(Skips.aniskipEpisode(malId: 269, episodeCount: 366, absoluteOrder: order, parsed: p(2, 2)), 4)
        XCTAssertNil(Skips.aniskipEpisode(malId: 269, episodeCount: 366, absoluteOrder: order, parsed: p(1, 400)))
        XCTAssertNil(Skips.aniskipEpisode(malId: nil, episodeCount: 12, absoluteOrder: [], parsed: p(nil, nil, 1)))
        let rec = Skips.mergeAniskip(nil, titleKey: "anime:fairy tail", malId: 6702, found: [1: list, 2: []], now: 1000)
        XCTAssertEqual(Skips.aniskipTodo(rec, malId: 6702, numbers: [1, 2, 3, 3], now: 2000), [3])
        XCTAssertEqual(Skips.aniskipTodo(rec, malId: 6702, numbers: [1, 2, 3], now: 1000 + 15 * 86_400_000), [2, 3])
        XCTAssertEqual(Skips.aniskipTodo(rec, malId: 999, numbers: [1], now: 2000), [1])
        XCTAssertEqual(Skips.aniskipList(rec, malId: 6702, episode: 1), list)
        // a record written by the TV (JSON numbers) reads the same
        let tv = try! JSONSerialization.jsonObject(with: JSONSerialization.data(withJSONObject: rec)) as! Record
        XCTAssertEqual(Skips.aniskipList(tv, malId: 6702, episode: 1), list)
        XCTAssertTrue(Skips.skipsKey("anime:fairy tail").hasPrefix("s")); XCTAssertEqual(Skips.skipsKey("x").count, 25)
    }

    func testMarks() {
        var rec = Skips.applyMark(nil, itemId: "f1_a", titleKey: "show:x", season: 2, mark: .intro(61000, 151000), durationMs: 1400000)
        rec = Skips.applyMark(rec, itemId: "f1_a", titleKey: "show:x", season: 2, mark: .credits(1330000), durationMs: 1400000)
        // round trip through JSON, as it is stored on the stick
        rec = try! JSONSerialization.jsonObject(with: JSONSerialization.data(withJSONObject: rec)) as! Record
        XCTAssertEqual(Skips.resolve(itemId: "f1_a", marks: rec, chapters: [], aniskip: nil, durationMs: 1400000),
                       Skips.Times(intro: .init(start: 61000, end: 151000, source: "mark"), credits: .init(start: 1330000, source: "mark")))
        XCTAssertEqual(Skips.resolve(itemId: "f1_b", marks: rec, chapters: [], aniskip: nil, durationMs: 1300000),
                       Skips.Times(intro: .init(start: 61000, end: 151000, source: "season"), credits: .init(start: 1230000, source: "season")))
        let c = [ch(5000, "Opening"), ch(95000, "Main")]
        XCTAssertEqual(Skips.resolve(itemId: "f1_b", marks: rec, chapters: c, aniskip: nil, durationMs: 1300000).intro?.source, "chapters")
        XCTAssertEqual(Skips.resolve(itemId: "f1_b", marks: rec, chapters: [], aniskip: [.init(type: "op", start: 1000, end: 91000, length: 0)], durationMs: 1300000).intro?.source, "aniskip")
        XCTAssertEqual(Skips.resolve(itemId: "f1_a", marks: rec, chapters: c, aniskip: nil, durationMs: 1400000).intro?.source, "mark")
        rec = Skips.applyMark(rec, itemId: "f1_a", titleKey: "show:x", season: 2, mark: .clear, durationMs: 1400000)
        XCTAssertTrue((rec["items"] as? [String: Any])?.isEmpty ?? false)
        XCTAssertEqual(Skips.resolve(itemId: "f1_b", marks: rec, chapters: [], aniskip: nil, durationMs: 1300000), Skips.Times())
        XCTAssertEqual(Skips.marksKey("show:x", season: 2).count, 25)
    }

    func testWindows() {
        let t = Skips.Times(intro: .init(start: 60000, end: 150000, source: "chapters"), credits: .init(start: 1290000, source: "chapters"))
        XCTAssertFalse(Skips.inIntro(t, 59000)); XCTAssertTrue(Skips.inIntro(t, 60000)); XCTAssertFalse(Skips.inIntro(t, 149500))
        XCTAssertEqual(Skips.upNextAt(t, durationMs: 1420000), 1290000)
        XCTAssertEqual(Skips.upNextAt(Skips.Times(), durationMs: 1420000), 1400000)
        XCTAssertEqual(Skips.upNextAt(Skips.Times(credits: .init(start: 100000, source: "mark")), durationMs: 1420000), 1400000)
        XCTAssertNil(Skips.upNextAt(nil, durationMs: 0))
    }

    /// Store keys must match the TV's (core/src/skips.js), or the two would not find each other's marks.
    func testKeysMatchJavaScript() {
        XCTAssertEqual(Skips.marksKey("show:x", season: 2), "k55a331054381849d50e93edf")   // node: skips.marksKey('show:x', 2)
        XCTAssertEqual(Skips.skipsKey("anime:fairy tail"), "s048962be237052a4984ab38f")
    }
}
