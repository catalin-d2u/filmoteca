import XCTest
import Foundation
@testable import HouseholdCore

/// Seeded random and damaged inputs for every parser and rule of the core: the Swift twin of core/test/fuzz.test.js.
/// In Swift an overflow, an out-of-range conversion or a force unwrap stops the whole run (and the app on the phone), so
/// "never crashes" is checked simply by getting through. HH_FUZZ_SEED and HH_FUZZ_N change the seed and the rounds.
struct Rng {
    var s: UInt64
    init(_ seed: UInt64) { s = seed ^ 0x5DEECE66D }
    mutating func next() -> UInt64 {   // SplitMix64
        s = s &+ 0x9E3779B97F4A7C15
        var z = s
        z = (z ^ (z >> 30)) &* 0xBF58476D1CE4E5B9
        z = (z ^ (z >> 27)) &* 0x94D049BB133111EB
        return z ^ (z >> 31)
    }
    mutating func int(_ n: Int) -> Int { n <= 0 ? 0 : Int(next() % UInt64(n)) }
    mutating func chance(_ p: Double) -> Bool { Double(next() % 1_000_000) / 1_000_000 < p }
    mutating func pick<T>(_ a: [T]) -> T { a[int(a.count)] }
    mutating func bytes(_ n: Int) -> [UInt8] { (0..<n).map { _ in UInt8(truncatingIfNeeded: next()) } }
}

enum Fz {
    static let seed = UInt64(ProcessInfo.processInfo.environment["HH_FUZZ_SEED"] ?? "") ?? 20261123
    static let rounds = Int(ProcessInfo.processInfo.environment["HH_FUZZ_N"] ?? "") ?? 300
    static let nasty = ["", " ", "\u{0}", "\u{FEFF}", "…", "ă", "ș", "日本", "🎬", "\r\n", "-->", "{\\an8}", "<i>", "::", "99999999999999999999",
                        "-1", "1e309", "NaN", "%", "../", "\\", "&amp;", "<![CDATA[", "]]>", "\n\n", ":", "/"]
    static func text(_ r: inout Rng, _ n: Int) -> String {
        var s = ""
        for _ in 0..<n { if r.chance(0.2) { s += r.pick(nasty) } else { s.unicodeScalars.append(UnicodeScalar(UInt8(32 + r.int(95)))) } }
        return s
    }
    /// The input with a few random changes: a byte changed, a piece cut out or doubled, the end cut off, junk inserted.
    static func mutate(_ r: inout Rng, _ b: [UInt8]) -> [UInt8] {
        var x = b
        for _ in 0..<(1 + r.int(4)) {
            guard !x.isEmpty else { break }
            switch r.int(5) {
            case 0: x[r.int(x.count)] = UInt8(truncatingIfNeeded: r.next())
            case 1: let a = r.int(x.count), l = min(x.count - a, 1 + r.int(40)); x.removeSubrange(a..<(a + l))
            case 2: let a = r.int(x.count), l = min(x.count - a, 1 + r.int(40)); let piece = Array(x[a..<(a + l)]); x.insert(contentsOf: piece, at: r.int(x.count))
            case 3: x = Array(x.prefix(r.int(x.count)))
            default: x.insert(contentsOf: Array(r.pick(nasty).utf8), at: r.int(x.count))
            }
        }
        return x
    }
}

final class FuzzTests: XCTestCase {
    // MARK: subtitles
    func testSrtFromAnythingGivesSortedSaneCues() {
        var r = Rng(Fz.seed)
        let good = "1\n00:00:01,000 --> 00:00:02,500\nUnu\n\n2\n00:00:03,000 --> 00:00:04,000\n<i>Doi</i>\n\n3\n00:00:05,000 --> 00:00:04,000\nTrei\n"
        for i in 0..<Fz.rounds {
            let src = i % 3 == 0 ? Fz.text(&r, r.int(400)) : String(decoding: Fz.mutate(&r, Array(good.utf8)), as: UTF8.self)
            let cues = Subtitles.parseSrt(src)
            for (j, c) in cues.enumerated() {
                XCTAssertGreaterThan(c.end, c.start, src)
                if j > 0 { XCTAssertLessThanOrEqual(cues[j - 1].start, c.start, src) }
            }
        }
    }
    func testSrtOutOfOrderIsSortedAndKeepsTies() {
        let cues = Subtitles.parseSrt("2\n00:00:05,000 --> 00:00:06,000\nB\n\n1\n00:00:01,000 --> 00:00:02,000\nA\n\n3\n00:00:05,000 --> 00:00:05,000\nC\n")
        XCTAssertEqual(cues.map { $0.text }, ["A", "B", "C"])
        XCTAssertEqual(cues.last?.end, 7000)   // an end that is not after the start: the line stays 2 s, as on the TV
    }
    func testTimeWithAbsurdHoursIsRefusedNotACrash() {
        XCTAssertNil(Subtitles.parseTime("99999999999999999999:00:00,000"))
        XCTAssertNil(Subtitles.parseTime("9999999999999999:00:00"))
        XCTAssertEqual(Subtitles.parseTime("1:02:03,4"), 3_723_400)
        XCTAssertTrue(Subtitles.parseSrt("1\n99999999999999999999:00:00,000 --> 00:00:01,000\nX\n").isEmpty)
    }
    func testDecodingAnyBytesGivesUtf8ForThePlayer() {
        var r = Rng(Fz.seed &+ 1)
        let ro = Array("Și țară, înainte de toate – ăâî".utf8)
        for i in 0..<Fz.rounds {
            let b: [UInt8]
            switch i % 5 {
            case 0: b = r.bytes(r.int(300))
            case 1: b = [0xFF, 0xFE] + r.bytes(r.int(300))
            case 2: b = [0xFE, 0xFF] + r.bytes(r.int(301))
            case 3: b = [0xEF, 0xBB, 0xBF] + Fz.mutate(&r, ro)
            default: b = Fz.mutate(&r, ro)
            }
            let out = Subtitles.utf8ForPlayer(Data(b), format: "srt", lang: r.chance(0.5) ? "ro" : "en")
            XCTAssertNotNil(String(data: out.data, encoding: .utf8))
        }
    }
    func testUtf8CutInsideTheLastLetterStaysUtf8() {
        let cut = Array(Array("Ana are mere și pere ă".utf8).dropLast())
        let d = Subtitles.decode(Data(cut))
        XCTAssertEqual(d.encoding, "utf-8")
        XCTAssertEqual(d.text, "Ana are mere și pere ")
        // with no earlier letter that proves UTF-8, the same bytes may well be a legacy file
        XCTAssertNotEqual(Subtitles.decode(Data(Array("abc".utf8) + [0xC4])).encoding, "utf-8")
    }
    func testSidecarsFromOddNames() {
        var r = Rng(Fz.seed &+ 2)
        for _ in 0..<Fz.rounds {
            let video = Fz.text(&r, r.int(30)) + "." + r.pick(["mkv", "mp4", "", "MKV"])
            var sibs = [video]
            for _ in 0..<r.int(8) {
                let base = r.chance(0.5) ? Naming.stripExt(video) : Fz.text(&r, r.int(20))
                sibs.append(base + r.pick([".srt", ".ro.srt", ".eng.forced.srt", ".ass", ".sub", ".idx", ".sup", ".txt", ""]))
            }
            var subsDir = [(dir: String, name: String)]()
            for _ in 0..<r.int(4) { subsDir.append((dir: "Subs", name: Fz.text(&r, r.int(20)) + r.pick([".srt", ".vtt"]))) }
            let t = Subtitles.findSidecars(video: video, siblings: sibs, subsDir: subsDir)
            for x in t { XCTAssertTrue(Subtitles.extensions.contains(x.format), x.name) }
            if let i = Subtitles.pickDefault(t) { XCTAssertTrue(t.indices.contains(i)) }
            if let i = Subtitles.pickSidecar(t, remembered: r.pick([nil, "off", "ro", "en", "xx", "name:abc"])) { XCTAssertTrue(t.indices.contains(i)) }
        }
    }
    func testTrackChoiceWithAnyNames() {
        var r = Rng(Fz.seed &+ 3)
        let names = ["Romanian", "Track 2 - [Română]", "rum", "eng (SDH)", "English Forced", "Dezactivate", "日本語", "", "ro", "x"]
        for _ in 0..<Fz.rounds {
            var tracks = [(id: Int32, name: String)]()
            for i in 0..<r.int(6) { tracks.append((id: Int32(i) - (r.chance(0.2) ? 1 : 0), name: r.chance(0.6) ? r.pick(names) : Fz.text(&r, r.int(20)))) }
            let remembered: String? = r.pick([nil, "off", "ro", "en", "name:" + r.pick(names), Fz.text(&r, 5)])
            if let c = Subtitles.chooseTrack(tracks, remembered: remembered) { XCTAssertTrue(c == -1 || tracks.contains { $0.id == c }) }
            _ = Subtitles.langOfTrackName(Fz.text(&r, r.int(30)))
            _ = Subtitles.preference(forTrackId: Int32(r.int(5)) - 1, name: Fz.text(&r, 10))
            let at: Double? = r.pick([nil, 0, -1, 1e300, Double.infinity, Double.nan, Subtitles.offValidFromMs + 1])
            _ = Subtitles.rememberedChoice(sub: r.pick([nil, "", "off", "ro", "name:x"]), at: at)
        }
    }

    // MARK: media server answers
    static let desc = """
    <?xml version="1.0"?><root xmlns="urn:schemas-upnp-org:device-1-0"><URLBase>http://192.168.0.1:8200/</URLBase><device><friendlyName>Router</friendlyName><serviceList>
    <service><serviceType>urn:schemas-upnp-org:service:ConnectionManager:1</serviceType><controlURL>/ctl/CM</controlURL></service>
    <service><serviceType>urn:schemas-upnp-org:service:ContentDirectory:1</serviceType><controlURL>/ctl/ContentDir</controlURL></service>
    </serviceList></device></root>
    """
    static let browse = """
    <?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><u:BrowseResponse xmlns:u="urn:schemas-upnp-org:service:ContentDirectory:1"><Result>&lt;DIDL-Lite xmlns=&quot;urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/&quot; xmlns:dc=&quot;http://purl.org/dc/elements/1.1/&quot; xmlns:upnp=&quot;urn:schemas-upnp-org:metadata-1-0/upnp/&quot;&gt;&lt;container id=&quot;64$0&quot;&gt;&lt;dc:title&gt;Filme&lt;/dc:title&gt;&lt;/container&gt;&lt;item id=&quot;64$1&quot;&gt;&lt;dc:title&gt;Film&lt;/dc:title&gt;&lt;upnp:class&gt;object.item.videoItem&lt;/upnp:class&gt;&lt;res size=&quot;734003200&quot; duration=&quot;0:23:41.500&quot; protocolInfo=&quot;http-get:*:video/x-matroska:*&quot;&gt;http://192.168.0.1:8200/MediaItems/1.mkv&lt;/res&gt;&lt;/item&gt;&lt;/DIDL-Lite&gt;</Result><NumberReturned>2</NumberReturned><TotalMatches>2</TotalMatches><UpdateID>1</UpdateID></u:BrowseResponse></s:Body></s:Envelope>
    """
    func testDescriptionMutationsThrowOrGiveAnAddress() {
        var r = Rng(Fz.seed &+ 5)
        for _ in 0..<Fz.rounds {
            let b = Fz.mutate(&r, Array(Self.desc.utf8))
            let loc = r.pick(["http://192.168.0.1:8200/rootDesc.xml", "", "garbage", "http://[::1]:1/x"])
            guard let s = try? DLNA.parseDescription(Data(b), location: loc) else { continue }
            XCTAssertTrue(DLNA.isHttp(s.controlURL), s.controlURL)
            _ = try? DLNA.browseRequest(s, objectId: Fz.text(&r, 10))
        }
    }
    func testDescriptionEdgeCases() throws {
        let cm = "<service><serviceType>urn:schemas-upnp-org:service:ConnectionManager:1</serviceType><controlURL>/ctl/CM</controlURL></service>"
        // a ContentDirectory without a control address first, the real one after it
        let two = Self.desc.replacingOccurrences(of: cm, with: "<service><serviceType>urn:schemas-upnp-org:service:ContentDirectory:1</serviceType><controlURL> </controlURL></service>")
        XCTAssertEqual(try DLNA.parseDescription(Data(two.utf8), location: "http://192.168.0.1:8200/rootDesc.xml").controlURL, "http://192.168.0.1:8200/ctl/ContentDir")
        // a URLBase that is not an address: the description's own address is the base
        let badBase = Self.desc.replacingOccurrences(of: "http://192.168.0.1:8200/", with: "not a url")
        XCTAssertEqual(try DLNA.parseDescription(Data(badBase.utf8), location: "http://10.0.0.1:9000/d.xml").controlURL, "http://10.0.0.1:9000/ctl/ContentDir")
        // a control address nothing can open is refused, not handed on
        let bad = Self.desc.replacingOccurrences(of: "/ctl/ContentDir", with: "http://exa mple/ctl")
        XCTAssertThrowsError(try DLNA.parseDescription(Data(bad.utf8), location: "http://192.168.0.1:8200/rootDesc.xml"))
        XCTAssertThrowsError(try DLNA.browseRequest(DlnaServer(location: "", friendlyName: nil, controlURL: "a b", serviceType: DLNA.cds), objectId: "0"))
        XCTAssertThrowsError(try DLNA.parseDescription(Data(), location: "http://192.168.0.1/"))
    }
    func testBrowseMutationsGiveSaneNumbers() throws {
        var r = Rng(Fz.seed &+ 6)
        XCTAssertEqual(try DLNA.parseBrowse(Data(Self.browse.utf8)).items.first?.durationMs, 1_421_500)
        for _ in 0..<Fz.rounds {
            let text = String(decoding: Fz.mutate(&r, Array(Self.browse.utf8)), as: UTF8.self)
                .replacingOccurrences(of: "0:23:41.500", with: r.pick(["0:23:41.500", "99999999999999999:00:00", "1:2:1e309", "-1:00:00", "::", "1:00:nan", "0:00:00"]))
                .replacingOccurrences(of: "<NumberReturned>2", with: "<NumberReturned>" + r.pick(["2", "-5", "x", "99999999999999999999", ""]))
            guard let b = try? DLNA.parseBrowse(Data(text.utf8)) else { continue }
            XCTAssertGreaterThanOrEqual(b.returned, 0); XCTAssertGreaterThanOrEqual(b.total, 0)
            for it in b.items { if let d = it.durationMs { XCTAssertGreaterThanOrEqual(d, 0) } }
        }
    }
    func testDurationEdgeCases() {
        XCTAssertEqual(DLNA.parseDuration("1:02:03.5"), 3_723_500)
        for s in ["99999999999999999:00:00", "1:2:1e309", "1:00:nan", "-1:00:00", "", "1:2", "a:b:c", "1:00:inf"] { XCTAssertNil(DLNA.parseDuration(s), s) }
    }

    // MARK: file names and the library
    func testNamingAndLibraryWithOddPaths() {
        var r = Rng(Fz.seed &+ 7)
        let parts = ["Seriale", "Filme", "Anime", "Season 1", "Season 99999999999999999", "Sezonul 2", "S01E01", "S1E9999", "[Grup] Titlu - 01", "Film (2010)",
                     "x264", "日本", "", ".", "..", "Ep 5", "1x02", "S01E01-E99999", "Episode 01", "Show S01E01E02E03"]
        var files = [MediaFile]()
        for i in 0..<Fz.rounds {
            var comps = [String]()
            for _ in 0..<(1 + r.int(4)) { comps.append(r.chance(0.7) ? r.pick(parts) : Fz.text(&r, r.int(25))) }
            let path = comps.joined(separator: r.pick(["/", "\\"])) + r.pick([".mkv", ".mp4", "", ".MKV"])
            XCTAssertFalse(Naming.parse(path).kind.isEmpty, path)
            files.append(MediaFile(itemId: "f1_" + String(i), path: path, size: Int64(r.int(1000))))
        }
        // corrections from the stick can hold anything another device wrote
        var corr = [String: Correction]()
        for i in 0..<min(40, files.count) {
            corr["f1_" + String(i)] = Correction(kind: r.pick([nil, "show", "anime", "movie", "zzz"]), title: r.pick([nil, "", "X"]), year: r.pick([nil, -1, Int.max]),
                                                 season: r.pick([nil, 0, -5, Int.max, Int.min]), episodes: r.pick([nil, [], [1], [Int.max], [3, 2]]), absolute: r.pick([nil, -1, Int.max]))
        }
        let lib = Library(files: files, corrections: corr)
        XCTAssertEqual(lib.byItem.count, files.count)
        for e in lib.byItem.values {
            _ = Library.episodeLabel(e)
            _ = Skips.aniskipEpisode(malId: 1, episodeCount: nil, absoluteOrder: ["s1e1"], parsed: e.parsed)
            // following "next episode" from any episode ends, and only ever moves forward
            var cur = e, steps = 0
            while let nx = lib.nextEpisode(after: cur.id) {
                XCTAssertGreaterThan(nx.sortKey, cur.sortKey)
                cur = nx; steps += 1
                if steps > files.count { XCTFail("next episode loops from \(e.file.path)"); break }
            }
            cur = e; steps = 0   // and "previous" only ever moves back
            while let pv = lib.previousEpisode(before: cur.id) {
                XCTAssertLessThan(pv.sortKey, cur.sortKey)
                cur = pv; steps += 1
                if steps > files.count { XCTFail("previous episode loops from \(e.file.path)"); break }
            }
        }
    }
    func testEpisodeLabelsAfterOddCorrections() {
        let f = MediaFile(itemId: "f1_a", path: "Seriale/X/Season 1/X.S01E02.mkv", size: 1)
        for c in [Correction(episodes: []), Correction(season: Int.max, episodes: [Int.max]), Correction(season: -3, episodes: [-1, 5])] {
            let lib = Library(files: [f], corrections: ["f1_a": c])
            XCTAssertFalse(Library.episodeLabel(lib.byItem["f1_a"]!).isEmpty)
        }
        XCTAssertEqual(Library.episodeLabel(Library(files: [f]).byItem["f1_a"]!), "S01E02")
    }
    func testBigLibraryBuildsQuickly() {
        var files = [MediaFile]()
        let kinds = ["Filme", "Seriale", "Anime"]
        for i in 0..<1500 {
            let k = kinds[i % 3], show = "Serial \(i / 6)"
            let path = k == "Filme" ? "Filme/Film Numarul \(i) (\(1950 + i % 70)).mkv" : "\(k)/\(show)/Season \(1 + i % 2)/\(show).S0\(1 + i % 2)E0\(1 + i % 6).1080p.x264.mkv"
            files.append(MediaFile(itemId: "f1_\(i)", path: path, size: Int64(1000 + i)))
        }
        let t0 = Date()
        let lib = Library(files: files)
        let ms = Int(Date().timeIntervalSince(t0) * 1000)
        print("library of 1500 files built in \(ms) ms")
        XCTAssertEqual(lib.byItem.count, 1500)
        XCTAssertLessThan(ms, 10_000)
    }

    // MARK: records, clocks, queues
    func testRecordsAndClocksFromGarbage() {
        var r = Rng(Fz.seed &+ 8)
        let good = [UInt8](RecordCodec.encode(["key": "k", "hlc": "001795300000000-0000-tv1", "positionMs": 5]))
        for _ in 0..<Fz.rounds {
            if let rec = RecordCodec.decode(Data(Fz.mutate(&r, good))) { XCTAssertEqual(RecordCodec.crc(rec.filter { $0.key != "crc" }), rec["crc"] as? String) }
            let h = String(decoding: Fz.mutate(&r, Array("001795300000000-0000-tv1".utf8)), as: UTF8.self)
            let clock = HLC(device: "abc"); clock.observe(h)
            let a = clock.tick(), b = clock.tick()
            XCTAssertLessThan(HLC.compare(a, b), 0, h)
            _ = RecordStore.parseFileName(Fz.text(&r, 40) + ".json")
        }
    }
    func testPendingQueueSurvivesOddValues() throws {
        let body: Record = ["s": "ă🎬\u{0}", "i": Int64.max, "n": -1, "b": true, "z": NSNull(), "a": [1, "x", ["k": false]] as [Any], "d": 1.5]
        let enc = try JSONEncoder().encode(PendingSave(body: body.mapValues(AnyCodable.init), createdAt: 7))
        let dec = try JSONDecoder().decode(PendingSave.self, from: enc)
        XCTAssertEqual(dec.createdAt, 7)
        XCTAssertEqual(dec.body["s"]?.value as? String, "ă🎬\u{0}")
    }
    func testProgressRulesWithAbsurdNumbers() {
        for (p, d) in [(Int64.max, Int64.max), (Int64.min, Int64.max), (Int64.max, 1), (-1, Int64.min), (0, 0)] { _ = ProgressRules.isWatched(p, d) }
        let odd: [String: Record] = ["a": ["itemId": "a", "positionMs": 1e300, "hlc": "x"], "b": ["itemId": "b", "positionMs": "12"],
                                     "c": ["itemId": "c", "positionMs": Int64.min, "watched": "yes"], "d": ["itemId": "d", "positionMs": 6000, "hlc": "001795300000000-0000-tv1"],
                                     "e": [:], "f": ["itemId": "f", "positionMs": Double.nan], "g": ["positionMs": 6000]]   // "g": no item id, left out like on the TV
        XCTAssertEqual(ProgressSession.continueWatching(odd).count, 2)
        XCTAssertEqual(ProgressRules.resumePoint(["positionMs": 1e300]), Num.maxSafe)
        XCTAssertEqual(ProgressRules.resumePoint(["positionMs": -7]), 0)
        XCTAssertEqual(Num.int64(Int64.min), -Num.maxSafe)
        XCTAssertNil(Num.int64("12")); XCTAssertNil(Num.int64(Double.infinity))
    }
    func testFingerprintRangesForOddSizes() throws {
        for size: Int64 in [-5, 0, 1, 65535, 65536, 65537, 131071, 131072, 131073, Int64.max] {
            let rs = MediaIdentity.ranges(size: size)
            for x in rs { XCTAssertLessThanOrEqual(x.start, x.end); XCTAssertLessThan(x.end, size) }
            if size > 0 && size < 300_000 {
                let data = Data(count: Int(size))
                XCTAssertTrue(try MediaIdentity.fingerprint(size: size, chunks: rs.map { data.subdata(in: Int($0.start)..<Int($0.end + 1)) }).hasPrefix("f1_"))
            }
        }
        XCTAssertThrowsError(try MediaIdentity.fingerprint(size: 10, chunks: [Data(count: 3)]))
    }
    func testSecretsNeverSurviveRedaction() {
        var r = Rng(Fz.seed &+ 9)
        for _ in 0..<Fz.rounds {
            let secret = "S3cr" + String(r.int(100_000)) + "t"
            let s = Fz.text(&r, r.int(20)) + " " + r.pick(["smb://user:\(secret)@192.168.0.1/g", "password=\(secret)", "\"pass\": \"\(secret)\"", "http://x/?token=\(secret)&a=1", "pwd: \(secret)"]) + " " + Fz.text(&r, r.int(20))
            XCTAssertFalse(Redact.redact(s).contains(secret), s)
        }
    }

    // MARK: skip intro and next episode
    func testSkipTimesFromAbsurdValues() {
        var r = Rng(Fz.seed &+ 10)
        let nums: [Any] = [0, -1, 1e300, -1e300, Double.greatestFiniteMagnitude, 1.5, Int64.max, Int64.min, "12", NSNull(), 90, 1420]
        for _ in 0..<Fz.rounds {
            var results = [[String: Any]]()
            for _ in 0..<r.int(4) {
                results.append(["skipType": r.pick(["op", "ed", "mixed-op", "recap", "mixed-recap", "x"]), "interval": ["startTime": r.pick(nums), "endTime": r.pick(nums)] as [String: Any], "episodeLength": r.pick(nums)])
            }
            let items = Skips.parseAniskip(["results": results])
            let dur = Int64(r.pick([0, 1_440_000, 120_000, Int(Int32.max)]))
            let marks: [String: Any] = ["intro": [r.pick(nums), r.pick(nums)] as [Any], "creditsLeft": r.pick(nums),
                                        "items": ["f1_x": ["intro": [r.pick(nums), r.pick(nums)] as [Any], "credits": r.pick(nums)] as [String: Any]] as [String: Any]]
            var chapters = [Skips.Chapter]()
            for _ in 0..<r.int(4) { chapters.append(Skips.Chapter(start: Int64(r.int(3_000_000)) - 1000, end: r.chance(0.5) ? Int64(r.int(3_000_000)) : nil, name: r.pick(["Opening", "Ending", "Preview", "", "OP", "Recap", "Previously on"]))) }
            var db: [String: Any] = [:]
            for k in ["intro", "recap", "credits", "outro"] where r.chance(0.6) {
                let one: [String: Any] = ["start_ms": r.pick(nums), "end_ms": r.pick(nums), "start_sec": r.pick(nums)]
                db[k] = r.chance(0.5) ? one : [one, one] as [Any]
            }
            let segs = Skips.parseTheIntroDb(db) + Skips.parseIntroDb(db)
            let t = Skips.resolve(itemId: "f1_x", marks: marks, chapters: chapters, aniskip: items, segs: segs, durationMs: dur)
            if let rc = t.recap { XCTAssertLessThan(rc.start, rc.end) }
            _ = Skips.inIntro(t, Int64(r.int(3_000_000))); _ = Skips.inRecap(t, Int64(r.int(3_000_000)))
            let srec = Skips.mergeSegs(nil, titleKey: "show:x", imdbId: "tt0944947", found: ["s1e1": (t: segs, i: nil)], now: 1)
            _ = Skips.segsList(srec, imdbId: "tt0944947", key: "s1e1")
            if let at = Skips.upNextAt(t, durationMs: dur) { XCTAssertLessThanOrEqual(at, dur) }
            let rec = Skips.mergeAniskip(nil, titleKey: "anime:x", malId: 1, found: [1: items], now: 1)
            _ = Skips.aniskipList(rec, malId: 1, episode: 1)
            _ = Skips.aniskipTodo(rec, malId: 1, numbers: [1, 2, 1], now: Int64.max / 2)
        }
    }
}
