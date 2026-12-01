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
            ["interval": ["startTime": 1, "endTime": 9], "skipType": "recap", "episodeLength": 1420],
            ["interval": ["startTime": 1, "endTime": 9], "skipType": "filler"]]]
        let list = Skips.parseAniskip(json)
        XCTAssertEqual(list, [.init(type: "op", start: 88500, end: 178500, length: 1420100), .init(type: "op", start: 60000, end: 150000, length: 1600000),
                              .init(type: "ed", start: 1290200, end: 1380000, length: 1421000), .init(type: "recap", start: 1000, end: 9000, length: 1420000)])
        let a = Skips.fromAniskip(list, durationMs: 1419000)
        XCTAssertEqual(a.intro?.0, 88500); XCTAssertEqual(a.credits, 1290200); XCTAssertEqual(a.recap?.0, 1000); XCTAssertEqual(a.recap?.1, 9000)
        XCTAssertNil(Skips.fromAniskip([.init(type: "recap", start: 0, end: 2000, length: 0)], durationMs: 1420000).recap, "a 2-second recap is not one")
        XCTAssertTrue(Skips.aniskipURL(malId: 6702, episode: 12).absoluteString.contains("types=recap"))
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
        // saved before recaps were asked (no version): asked again; one not asked yet keeps its intro meanwhile
        let old3: [String: Any] = ["r": [["op", Int64(88500), Int64(178500), Int64(1420100)]], "at": Int64(1000)]
        let before: Record = ["titleKey": "anime:fairy tail", "malId": 6702, "eps": ["1": old3, "3": old3]]
        XCTAssertEqual(Skips.aniskipTodo(before, malId: 6702, numbers: [1, 2, 3], now: 2000), [1, 2, 3])
        let after = Skips.mergeAniskip(before, titleKey: "anime:fairy tail", malId: 6702, found: [1: list], now: 3000)
        XCTAssertEqual(Skips.aniskipList(after, malId: 6702, episode: 3)?.first?.start, 88500)
        XCTAssertEqual(Skips.aniskipTodo(after, malId: 6702, numbers: [1, 3], now: 4000), [3])
        // the stick's copy written by a device that does not ask for recaps: joining keeps what this one knows
        let phone: Record = ["titleKey": "anime:fairy tail", "malId": 6702, "eps": ["1": ["r": [] as [Any], "at": Int64(3500)], "4": ["r": [] as [Any], "at": Int64(3600)]]]
        let joined = Skips.joinRecords(after, phone, idField: "malId")!
        XCTAssertEqual(Set((joined["eps"] as! [String: Any]).keys), ["1", "3", "4"])
        XCTAssertEqual(((joined["eps"] as! [String: Any])["1"] as! [String: Any])["v"] as? Int64, 2)
        XCTAssertEqual(Skips.joinRecords(after, ["malId": 1, "eps": [String: Any]()], idField: "malId")?["malId"] as? Int, 1, "another id on the stick wins")
        XCTAssertNotNil(Skips.joinRecords(nil, phone, idField: "malId")); XCTAssertNotNil(Skips.joinRecords(after, nil, idField: "malId"))
    }

    func testRecapChapters() {
        let r = Skips.fromChapters([ch(0, "Previously on"), ch(45000, "Opening"), ch(135000, "Part A"), ch(1300000, "Credits")], durationMs: 1400000)
        XCTAssertEqual(r.recap?.0, 0); XCTAssertEqual(r.recap?.1, 45000); XCTAssertEqual(r.intro?.0, 45000); XCTAssertEqual(r.credits, 1300000)
        for n in ["Recap", "Rezumat", "Anterior în serial", "Récapitulatif", "Résumé de l'épisode", "Was bisher geschah", "Story so far", "Recapitulation", "Last time on Show"] {
            XCTAssertEqual(Skips.fromChapters([ch(0, n), ch(30000, "Episode")], durationMs: 1400000).recap?.1, 30000, n)
        }
        for n in ["Prologue", "Chapter 1", "Opening", "Capitolul 1", "Escape", "The Last Time", "Resume", "Anterior"] {
            XCTAssertNil(Skips.fromChapters([ch(0, n), ch(30000, "Episode")], durationMs: 1400000).recap, n)
        }
        XCTAssertNil(Skips.fromChapters([ch(0, "Recap"), ch(3000, "A")], durationMs: 1400000).recap, "too short")
        XCTAssertNil(Skips.fromChapters([ch(0, "Recap"), ch(600000, "A")], durationMs: 1400000).recap, "too long")
        XCTAssertNil(Skips.fromChapters([ch(900000, "Recap"), ch(960000, "A")], durationMs: 1400000).recap, "late in the episode")
    }

    func testSeriesDatabases() throws {
        let urls = Skips.segURLs(imdbId: "tt0903747", season: 2, episode: 3)
        XCTAssertEqual(urls[0].absoluteString, "https://api.theintrodb.org/v4/media?imdb_id=tt0903747&season=2&episode=3")
        XCTAssertEqual(urls[1].absoluteString, "https://api.introdb.app/segments?imdb_id=tt0903747&season=2&episode=3")
        func js(_ s: String) -> Any { try! JSONSerialization.jsonObject(with: Data(s.utf8), options: [.fragmentsAllowed]) }
        let a = Skips.parseTheIntroDb(js(#"{"tvdb_id":121361,"type":"tv","season":2,"episode":1,"intro":[{"start_ms":null,"end_ms":114087}],"credits":[{"start_ms":3081451,"end_ms":null}],"recap":[{"start_ms":0,"end_ms":62000},{"start_ms":5,"end_ms":2}]}"#))
        XCTAssertEqual(a, [.init(type: "intro", start: 0, end: 114087, fromStart: true), .init(type: "recap", start: 0, end: 62000), .init(type: "credits", start: 3081451, end: nil)])
        let b = Skips.parseIntroDb(js(#"{"imdb_id":"tt0944947","intro":{"start_sec":6,"end_sec":109,"start_ms":6000,"end_ms":109000,"confidence":1},"recap":null,"outro":{"start_ms":3080000,"end_ms":3164000},"no_recap":false}"#))
        XCTAssertEqual(b, [.init(type: "intro", start: 6000, end: 109000), .init(type: "credits", start: 3080000, end: 3164000)])
        XCTAssertEqual(Skips.parseIntroDb(js(#"{"recap":{"start_sec":0,"end_sec":40}}"#)), [.init(type: "recap", start: 0, end: 40000)])
        for o in ["null", "\"x\"", "[]", #"{"intro":"x"}"#, #"{"intro":[null,{"start_ms":"a"}]}"#] {
            XCTAssertEqual(Skips.parseTheIntroDb(js(o)), [], o); XCTAssertEqual(Skips.parseIntroDb(js(o)), [], o)
        }
        // stored as on the stick (JSON round trip), then read back as one list
        let rec0 = Skips.mergeSegs(nil, titleKey: "show:x", imdbId: "tt0944947", found: ["s2e1": (t: a, i: b)], now: 1)
        let rec = try JSONSerialization.jsonObject(with: JSONSerialization.data(withJSONObject: rec0)) as! Record
        let both = Skips.segsList(rec, imdbId: "tt0944947", key: "s2e1")!
        XCTAssertEqual(both[0], .init(type: "intro", start: 0, end: 114087, fromStart: true, side: "t"))
        let d = Skips.fromSegDb(both, durationMs: 3165000)
        XCTAssertEqual(d.intro?.0, 6000); XCTAssertEqual(d.recap?.1, 62000); XCTAssertEqual(d.credits, 3080000)
        XCTAssertNil(Skips.fromSegDb(both, durationMs: 3230000).credits, "another cut")
        func c(_ s: Int64, _ e: Int64?, _ side: String) -> Skips.SegItem { .init(type: "credits", start: s, end: e, side: side) }
        XCTAssertNil(Skips.fromSegDb([c(3081451, nil, "t")], durationMs: 3200000).credits, "no end and nobody to agree")
        XCTAssertEqual(Skips.fromSegDb([c(3081451, nil, "t"), c(3084000, nil, "i")], durationMs: 3200000).credits, 3084000)
        XCTAssertNil(Skips.fromSegDb([c(3081451, nil, "t"), c(3070000, nil, "i")], durationMs: 3200000).credits, "they disagree")
        XCTAssertEqual(Skips.fromSegDb([c(3150000, 3200000, "t"), c(3160000, 3190000, "i")], durationMs: 3200000).credits, 3160000)
        XCTAssertNil(Skips.fromSegDb([c(1500000, 3200000, "t")], durationMs: 3200000).credits)
        XCTAssertNil(Skips.fromSegDb([c(2500000, 3200000, "t")], durationMs: 3200000).credits)
        XCTAssertNil(Skips.fromSegDb([c(3081451, 3200000, "t")], durationMs: 0).credits)
        XCTAssertNil(Skips.fromSegDb([.init(type: "intro", start: 3300000, end: 3390000)], durationMs: 3200000).intro)
        // order of sources and the recap/intro rules (same cases as the JS test)
        let dur: Int64 = 3165000
        let onlyT = Skips.segsList(Skips.mergeSegs(nil, titleKey: "show:x", imdbId: "tt1", found: ["k": (t: a, i: nil)], now: 1), imdbId: "tt1", key: "k")
        var r = Skips.resolve(itemId: "f1_a", marks: nil, chapters: [], aniskip: nil, segs: onlyT, durationMs: dur)
        XCTAssertEqual(r, Skips.Times(intro: .init(start: 62000, end: 114087, source: "db"), credits: nil, recap: .init(start: 0, end: 62000, source: "db")))
        func seg(_ t: String, _ s: Int64, _ e: Int64) -> Skips.SegItem { .init(type: t, start: s, end: e) }
        r = Skips.resolve(itemId: "f1_a", marks: nil, chapters: [], aniskip: nil, segs: [seg("recap", 0, 50000), seg("intro", 40000, 120000)], durationMs: dur)
        XCTAssertEqual(r.recap, .init(start: 0, end: 40000, source: "db"))
        r = Skips.resolve(itemId: "f1_a", marks: nil, chapters: [], aniskip: nil, segs: [seg("recap", 30000, 50000), seg("intro", 20000, 120000)], durationMs: dur)
        XCTAssertNil(r.recap)
        r = Skips.resolve(itemId: "f1_a", marks: nil, chapters: [], aniskip: nil, segs: [.init(type: "recap", start: 0, end: 62000, side: "t"), .init(type: "intro", start: 6000, end: 109000, side: "i")], durationMs: dur)
        XCTAssertNil(r.recap); XCTAssertEqual(r.intro?.start, 6000)
        r = Skips.resolve(itemId: "f1_a", marks: nil, chapters: [], aniskip: nil, segs: [seg("recap", 0, 20000), seg("intro", 60000, 120000)], durationMs: dur)
        XCTAssertEqual(r.recap?.end, 20000); XCTAssertEqual(r.intro?.start, 60000)
        r = Skips.resolve(itemId: "f1_a", marks: nil, chapters: [ch(0, "Recap"), ch(20000, "Opening"), ch(100000, "A")], aniskip: nil, segs: [seg("recap", 0, 50000), seg("intro", 40000, 120000)], durationMs: dur)
        XCTAssertEqual(r.recap, .init(start: 0, end: 20000, source: "chapters")); XCTAssertEqual(r.intro?.source, "chapters")
    }

    func testSeriesLookups() {
        func p(_ s: Int?, _ e: [Int]?, _ a: Int? = nil) -> ParsedName { ParsedName(kind: "show", title: "x", season: s, episodes: e, absolute: a) }
        XCTAssertEqual(Skips.segEpisode(p(2, [5, 6])), "s2e5"); XCTAssertEqual(Skips.segEpisode(p(nil, [3])), "s1e3")
        XCTAssertNil(Skips.segEpisode(p(0, [1]))); XCTAssertNil(Skips.segEpisode(p(nil, [120], 120))); XCTAssertNil(Skips.segEpisode(p(nil, nil)))
        XCTAssertTrue(Skips.imdbOk("tt0944947")); XCTAssertFalse(Skips.imdbOk("0944947")); XCTAssertFalse(Skips.imdbOk("tt1 OR 1"))
        let intro = Skips.SegItem(type: "intro", start: 0, end: 60000)
        var rec = Skips.mergeSegs(nil, titleKey: "show:x", imdbId: "tt0944947", found: ["s1e1": (t: [intro], i: []), "s1e2": (t: [], i: nil)], now: 1000)
        func todo(_ r: Record, _ id: String, _ k: [String?], _ now: Int64) -> [String] { Skips.segsTodo(r, imdbId: id, keys: k, now: now).map { $0.key + ":" + $0.ask } }
        XCTAssertEqual(todo(rec, "tt0944947", ["s1e1", "s1e2", "s1e3", "s1e3", nil], 2000), ["s1e2:i", "s1e3:ti"])
        XCTAssertEqual(todo(rec, "tt0944947", ["s1e1"], 1000 + 15 * 86_400_000), ["s1e1:i"])
        XCTAssertEqual(todo(rec, "tt0000001", ["s1e1"], 2000), ["s1e1:ti"])
        rec = Skips.mergeSegs(rec, titleKey: "show:x", imdbId: "tt0944947", found: ["s1e2": (t: nil, i: [.init(type: "recap", start: 0, end: 30000)])], now: 3000)
        XCTAssertEqual(Skips.segsList(rec, imdbId: "tt0944947", key: "s1e2"), [.init(type: "recap", start: 0, end: 30000, side: "i")])
        XCTAssertEqual(((rec["eps"] as! [String: Any])["s1e2"] as! [String: Any])["v"] as? Int64, 1)
    }

    func testRecapWindow() {
        let t = Skips.Times(intro: .init(start: 40000, end: 100000, source: "db"), recap: .init(start: 0, end: 40000, source: "db"))
        XCTAssertTrue(Skips.inRecap(t, 0)); XCTAssertFalse(Skips.inRecap(t, 39500)); XCTAssertFalse(Skips.inIntro(t, 39500)); XCTAssertTrue(Skips.inIntro(t, 40000))
        XCTAssertFalse(Skips.inRecap(Skips.Times(), 0)); XCTAssertFalse(Skips.inRecap(nil, 0))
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
        XCTAssertEqual(Skips.segsKey("show:x"), "g98cbde96b847c2df32a64db6")
    }
}
