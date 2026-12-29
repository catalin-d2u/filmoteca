import XCTest
@testable import HouseholdCore

/// Runs the same JSON vectors as the JavaScript core (core/vectors/*.json) so both clients agree.
final class VectorTests: XCTestCase {
    static let vectors = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../../core/vectors").standardized
    func load(_ name: String) throws -> [String: Any] {
        try JSONSerialization.jsonObject(with: Data(contentsOf: VectorTests.vectors.appendingPathComponent(name))) as! [String: Any]
    }
    static func gen(_ n: Int, _ seed: Int) -> Data { Data((0..<n).map { i in UInt8(truncatingIfNeeded: i &* 31 &+ seed &* 7 &+ (i >> 9)) }) }

    func testIdentityVectors() throws {
        for v in try load("identity.json")["vectors"] as! [[String: Any]] {
            let size = (v["size"] as! NSNumber).intValue, seed = (v["seed"] as! NSNumber).intValue
            let data = VectorTests.gen(size, seed)
            let id = try MediaIdentity.fingerprint(size: Int64(size), chunks: MediaIdentity.ranges(size: Int64(size)).map { data.subdata(in: Int($0.start)..<Int($0.end + 1)) })
            XCTAssertEqual(id, v["id"] as? String, "size \(size)")
        }
    }
    func testNamingVectors() throws {
        for v in try load("naming.json")["vectors"] as! [[String: Any]] {
            let path = v["path"] as! String, exp = v["expect"] as! [String: Any], got = Naming.parse(path)
            XCTAssertEqual(got.kind, exp["kind"] as? String, path)
            XCTAssertEqual(got.title, exp["title"] as? String, path)
            XCTAssertEqual(got.year, (exp["year"] as? NSNumber)?.intValue, path)
            XCTAssertEqual(got.season, (exp["season"] as? NSNumber)?.intValue, path)
            XCTAssertEqual(got.episodes, (exp["episodes"] as? [NSNumber])?.map { $0.intValue }, path)
            XCTAssertEqual(got.absolute, (exp["absolute"] as? NSNumber)?.intValue, path)
            XCTAssertEqual(got.group, exp["group"] as? String, path)
            XCTAssertEqual(got.episodeTitle, exp["episodeTitle"] as? String, path)
        }
    }
    func testCodecMatchesJS() throws {
        for v in try load("codec.json")["vectors"] as! [[String: Any]] {
            let rec = v["record"] as! [String: Any]
            XCTAssertEqual(RecordCodec.canonical(rec), v["canonical"] as? String)
            // Key order in the file may differ (JS keeps insertion order, Swift dictionaries have none);
            // what must match is the checksum over the canonical form, and each side must read the other's file.
            let mine = RecordCodec.encode(rec)
            let fromJS = RecordCodec.decode((v["encoded"] as! String).data(using: .utf8)!)
            let fromSwift = RecordCodec.decode(mine)
            XCTAssertNotNil(fromJS); XCTAssertNotNil(fromSwift)
            XCTAssertEqual(fromSwift?["crc"] as? String, fromJS?["crc"] as? String)
            XCTAssertEqual(fromSwift.map { RecordCodec.canonical($0) }, fromJS.map { RecordCodec.canonical($0) })
        }
    }
    func testScenarios() async throws {
        for sc in try load("scenarios.json")["scenarios"] as! [[String: Any]] { try await ScenarioRunner.run(sc) }
    }
    func testSidecarsAndRomanianDecoding() {
        let s = Subtitles.findSidecars(video: "Movie.mkv", siblings: ["Movie.mkv", "Movie.srt", "Movie.ro.srt", "Movie.en.srt", "Other.srt", "Movie.sup"])
        XCTAssertEqual(Set(s.map { $0.name }), ["Movie.srt", "Movie.ro.srt", "Movie.en.srt", "Movie.sup"])
        XCTAssertEqual(s[Subtitles.pickDefault(s)!].name, "Movie.ro.srt")
        let cp1250 = Data([0xAA, 0x69, 0x20, 0xFE, 0x61, 0x72, 0xE3])
        let out = Subtitles.utf8ForPlayer(cp1250, format: "srt", lang: "ro")
        XCTAssertEqual(String(data: out.data, encoding: .utf8), "Și țară"); XCTAssertEqual(out.encoding, "windows-1250")
    }
    /// The XML reader gives the same tree as core/src/xml.js on the DLNA fixtures and hundreds of damaged copies of them
    /// (core/vectors/xml.json, made by core/tools/gen-xml-vectors.js).
    func testXmlVectorsReadAsOnTheTV() throws {
        func same(_ a: String, _ b: String) -> Bool { Array(a.unicodeScalars) == Array(b.unicodeScalars) }
        func diff(_ n: XNode, _ t: [String: Any], _ at: String) -> String? {
            guard same(n.name, t["name"] as? String ?? "") else { return "\(at): name \(n.name.debugDescription) vs \(String(describing: t["name"]))" }
            let attrs = t["attrs"] as? [String: String] ?? [:]
            guard n.attrs.count == attrs.count, attrs.allSatisfy({ k, v in n.attrs[k].map { same($0, v) } ?? false }) else { return "\(at)/\(n.name): attrs \(n.attrs) vs \(attrs)" }
            guard same(n.text, t["text"] as? String ?? "") else { return "\(at)/\(n.name): text \(n.text.debugDescription) vs \(String(describing: t["text"]).debugDescription)" }
            let kids = t["children"] as? [[String: Any]] ?? []
            guard n.children.count == kids.count else { return "\(at)/\(n.name): \(n.children.count) children vs \(kids.count)" }
            for (i, (c, k)) in zip(n.children, kids).enumerated() { if let d = diff(c, k, "\(at)/\(n.name)[\(i)]") { return d } }
            return nil
        }
        let cases = try load("xml.json")["cases"] as? [[String: Any]] ?? []
        XCTAssertGreaterThan(cases.count, 300)
        var bad = 0
        for (i, c) in cases.enumerated() {
            guard let input = c["input"] as? String, let tree = c["tree"] as? [String: Any] else { XCTFail("case \(i) unreadable"); continue }
            if let d = diff(MiniXML.parse(input), tree, "") {
                bad += 1
                if bad <= 5 { XCTFail("case \(i): \(d)\ninput: \(input.prefix(300).debugDescription)") }
            }
        }
        XCTAssertEqual(bad, 0, "cases that differ from the TV's reader")
    }
    func testDlnaFixtures() throws {
        let fx = VectorTests.vectors.deletingLastPathComponent().appendingPathComponent("test/fixtures")
        let d = try DLNA.parseDescription(Data(contentsOf: fx.appendingPathComponent("rootDesc.xml")), location: "http://192.168.0.1:8200/rootDesc.xml")
        XCTAssertEqual(d.controlURL, "http://192.168.0.1:8200/ctl/ContentDir")
        let b = try DLNA.parseBrowse(Data(contentsOf: fx.appendingPathComponent("browse.xml")))
        XCTAssertEqual(b.items.count, 2); XCTAssertEqual(b.items[0].size, 734003200); XCTAssertEqual(b.items[0].durationMs, 1421500)
        XCTAssertEqual(b.items[0].title, "Episodul 1 – Început")
    }
    func testLibraryGroupingVectors() throws {
        for g in try load("naming.json")["libraries"] as! [[String: Any]] {
            let keys = g["keys"] as! [String: String]
            let lib = Library(files: keys.keys.sorted().map { MediaFile(itemId: $0, path: $0, size: 1) })
            for (path, want) in keys {
                let e = try XCTUnwrap(lib.byItem[path])
                XCTAssertEqual("\(e.titleKey) \(e.sortKey)", want, "\(g["name"] ?? ""): \(path)")
            }
        }
    }
    func testLibraryNextEpisodeAndIdentityTwins() {
        let lib = Library(files: [MediaFile(itemId: "f1_a", path: "TV Shows/Lost/Season 1/Episode 01.mkv", size: 1),
                                  MediaFile(itemId: "f1_b", path: "TV Shows/Lost/Season 1/Episode 02.mkv", size: 1),
                                  MediaFile(itemId: "f1_c", path: "TV Shows/Other/Season 1/Episode 01.mkv", size: 1)])
        XCTAssertEqual(lib.nextEpisode(after: "f1_a")?.id, "f1_b")
        XCTAssertEqual(lib.previousEpisode(before: "f1_b")?.id, "f1_a")
        XCTAssertNil(lib.previousEpisode(before: "f1_a"))
        XCTAssertNotEqual(lib.byItem["f1_a"]?.titleKey, lib.byItem["f1_c"]?.titleKey)
    }
}

/// In-memory share with per-device offline switch and write truncation (mirror of core/test/memfs.js).
actor MemShare { var files = [String: Data]()
    func list(_ dir: String) -> [String] { let pre = dir + "/"; return files.keys.filter { $0.hasPrefix(pre) && !$0.dropFirst(pre.count).contains("/") }.map { String($0.dropFirst(pre.count)) } }
    func read(_ p: String) throws -> Data { guard let d = files[p] else { throw CoreError.notFound(p) }; return d }
    func write(_ p: String, _ d: Data, truncate: Bool) throws { if files[p] != nil { throw CoreError.invalid("EEXIST") }; if truncate { files[p] = d.prefix(d.count / 2); throw CoreError.offline("reset") }; files[p] = d }
    func remove(_ p: String) { files[p] = nil }
}
final class MemView: ShareAdapter, @unchecked Sendable {
    let share: MemShare; var online = true, truncateNext = false
    init(_ s: MemShare) { share = s }
    func chk() throws { if !online { throw CoreError.offline("offline") } }
    func list(_ dir: String) async throws -> [String] { try chk(); return await share.list(dir) }
    func read(_ path: String) async throws -> Data { try chk(); return try await share.read(path) }
    func writeNew(_ path: String, _ data: Data) async throws { try chk(); let t = truncateNext; truncateNext = false; try await share.write(path, data, truncate: t) }
    func remove(_ path: String) async throws { try chk(); await share.remove(path) }
    func mkdirp(_ dir: String) async throws { try chk() }
}

enum ScenarioRunner {
    static func run(_ sc: [String: Any]) async throws {
        let share = MemShare(); let iso = ISO8601DateFormatter()
        var clock = Int64((iso.date(from: (sc["startTime"] as? String) ?? "2026-11-21T20:00:00Z")!.timeIntervalSince1970) * 1000)
        let clockRef = UnsafeMutablePointer<Int64>.allocate(capacity: 1); clockRef.pointee = clock
        var devices = [String: (view: MemView, store: RecordStore, now: () -> Int64)](), sessions = [String: ProgressSession]()
        for (name, cfgAny) in sc["devices"] as! [String: Any] {
            let cfg = cfgAny as! [String: Any], skew = (cfg["clockSkewMs"] as? NSNumber)?.int64Value ?? 0
            let now: () -> Int64 = { clockRef.pointee + skew }
            let v = MemView(share)
            devices[name] = (v, RecordStore(adapter: v, root: "/HouseholdPlayer", hlc: HLC(device: cfg["id"] as! String, now: now)), now)
        }
        let scName = sc["name"] as! String
        for (i, stAny) in (sc["steps"] as! [[String: Any]]).enumerated() {
            let st = stAny, op = st["op"] as! String, exp = st["expect"] as? [String: Any]
            let where_ = "\(scName) step \(i) \(op)"
            if op == "advance" { clock += (st["ms"] as! NSNumber).int64Value; clockRef.pointee = clock; continue }
            let d = devices[st["device"] as! String]!
            let key = "\(st["device"]!)|\(st["profile"] ?? "")|\(st["item"] ?? "")"
            func check(_ k: String, _ actual: Any?) {
                guard let e = exp, let want = e[k] else { return }
                XCTAssertEqual(RecordCodec.canonical(actual), RecordCodec.canonical(want), "\(where_): \(k)")
            }
            switch op {
            case "offline": d.view.online = false
            case "online": d.view.online = true
            case "truncateNextWrite": d.view.truncateNext = true
            case "start":
                let s = try ProgressSession(store: d.store, profileId: st["profile"] as! String, itemId: st["item"] as! String,
                                            durationMs: (st["durationMs"] as? NSNumber)?.int64Value ?? 1_440_000, sessionId: st["session"] as? String, now: d.now)
                sessions[key] = s
                check("resumeMs", try await s.start().resumeMs)
            case "refresh":
                let r = try await sessions[key]!.refresh(); check("changed", r.changed); check("resumeMs", r.changed ? r.resumeMs : nil)
            case "restart":
                let old = sessions[key]!
                let s = try ProgressSession(store: d.store, profileId: old.profileId, itemId: old.itemId, durationMs: old.durationMs, sessionId: old.sessionId, now: d.now)
                s.restoreQueue(old.pending, observed: old.observed); sessions[key] = s
            case "read":
                let r = try await d.store.get(try ProgressRules.collection(st["profile"] as! String), st["item"] as! String)
                check("positionSec", r.map { ProgressRules.int64($0["positionMs"]) / 1000 }); check("watched", r?["watched"]); check("device", r?["device"])
            case "compact": try await d.store.compact(try ProgressRules.collection(st["profile"] as! String))
            default:
                let s = sessions[key]!, pos = Int64(((st["pos"] as? NSNumber)?.doubleValue ?? 0) * 1000)
                var written: Any
                do {
                    switch op {
                    case "tick": written = try await s.tick(pos)
                    case "pause": written = try await s.pause(pos)
                    case "stop": written = try await s.stop(pos)
                    case "seeked": written = try await s.seeked(pos)
                    case "background": written = try await s.background(pos)
                    case "startOver": written = try await s.startOver()
                    case "complete": written = try await s.complete()
                    case "flush": written = try await s.flush()
                    default: XCTFail("unknown op \(op)"); continue
                    }
                } catch { written = "error" }
                check("written", written); check("waitingToSync", s.state.waitingToSync); if written as? String != "error" { check("superseded", s.state.superseded) }
            }
        }
        clockRef.deallocate()
    }
}
