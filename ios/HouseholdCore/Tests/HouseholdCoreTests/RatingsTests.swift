import XCTest
@testable import HouseholdCore

/// Same cases as core/test/meta.test.js "years and rating labels" and "IMDb ratings".
final class RatingsTests: XCTestCase {
    func testLabels() {
        XCTAssertEqual(TitleInfo.yearsLabel(year: 2004, endYear: 2012, running: false), "2004–2012")
        XCTAssertEqual(TitleInfo.yearsLabel(year: 2021, endYear: nil, running: true), "2021–prezent")
        XCTAssertEqual(TitleInfo.yearsLabel(year: 2010, endYear: 2010, running: nil), "2010")
        XCTAssertEqual(TitleInfo.yearsLabel(year: nil, endYear: nil, running: nil, fallbackYear: 1999), "1999")
        XCTAssertEqual(TitleInfo.yearsLabel(year: nil, endYear: nil, running: nil), "")
        XCTAssertEqual(TitleInfo.ratingText(8.24), "8,2")
        XCTAssertEqual(TitleInfo.ratingText(7), "7,0")
        XCTAssertEqual(TitleInfo.ratingText(nil), "")
        XCTAssertEqual(TitleInfo.ratingText(0), "")
    }

    func testScanStaleAndRecord() throws {
        let file = "tconst\taverageRating\tnumVotes\ntt0000001\t5.7\t2100\ntt0434665\t8.2\t98765\ntt1375666\t8.8\t2600000\ntt9999999\t6.1\t12"
        let v = ImdbRatings.scan(Data(file.utf8), ids: ["tt0434665", "tt1375666", "tt9999999", "tt0000404", "bad"])
        XCTAssertEqual(v.count, 4)
        XCTAssertEqual(v["tt0434665"], .some(ImdbRating(rating: 8.2, votes: 98765)))
        XCTAssertEqual(v["tt1375666"], .some(ImdbRating(rating: 8.8, votes: 2_600_000)))
        XCTAssertEqual(v["tt9999999"], .some(ImdbRating(rating: 6.1, votes: 12)), "last line without a newline")
        XCTAssertEqual(v["tt0000404"], .some(nil), "asked for, not in the file")
        // the digit count keeps ids with a leading zero apart
        XCTAssertEqual(ImdbRatings.scan(Data("tt1234567\t9.0\t5\n".utf8), ids: ["tt01234567"])["tt01234567"], .some(nil))

        let ids = ImdbRatings.ids(["tt0434665", nil, "tt0434665", "bad", "tt1375666"])
        XCTAssertEqual(ids, ["tt0434665", "tt1375666"])
        let old = RatingsRecord(fetchedAt: 1, values: ["tt0000001": ImdbRating(rating: 5, votes: 1), "tt0434665": ImdbRating(rating: 7, votes: 1)])
        let rec = old.merged(v, at: 1000)
        XCTAssertEqual(rec.rating("tt0434665"), ImdbRating(rating: 8.2, votes: 98765))
        XCTAssertEqual(rec.rating("tt0000001"), ImdbRating(rating: 5, votes: 1))
        XCTAssertEqual(rec.fetchedAt, 1000)
        XCTAssertNil(rec.rating(nil))

        let H: Int64 = 3_600_000, D = 24 * H
        XCTAssertTrue(ImdbRatings.stale(nil, ids: ids, now: 5))
        XCTAssertFalse(ImdbRatings.stale(nil, ids: [], now: 5), "nothing to rate, nothing to download")
        XCTAssertFalse(ImdbRatings.stale(rec, ids: ids, now: 1000 + 6 * D))
        XCTAssertTrue(ImdbRatings.stale(rec, ids: ids, now: 1000 + 8 * D), "a week old")
        XCTAssertFalse(ImdbRatings.stale(rec, ids: ids + ["tt7777777"], now: 1000 + 10 * 60_000), "a new title waits an hour after the last download")
        XCTAssertTrue(ImdbRatings.stale(rec, ids: ids + ["tt7777777"], now: 1000 + 2 * H))
        XCTAssertFalse(ImdbRatings.stale(rec, ids: ["tt0000404"], now: 1000 + 2 * H), "a title IMDb has no rating for is not asked again")

        // the record as the TV writes it (JSON), and back
        let json = #"{"fetchedAt":1000,"values":{"tt0434665":[8.2,98765],"tt0000404":null,"junk":[1,2]},"hlc":"x","key":"imdb"}"#
        let parsed = try XCTUnwrap(RatingsRecord(record: try XCTUnwrap(JSONSerialization.jsonObject(with: Data(json.utf8)) as? Record)))
        XCTAssertEqual(parsed.values.count, 2)
        XCTAssertEqual(parsed.rating("tt0434665"), ImdbRating(rating: 8.2, votes: 98765))
        XCTAssertEqual(parsed.values["tt0000404"], .some(nil))
        let again = try JSONSerialization.data(withJSONObject: parsed.record)
        XCTAssertEqual(RatingsRecord(record: try XCTUnwrap(JSONSerialization.jsonObject(with: again) as? Record)), parsed)
    }

    func testGzipPayload() throws {
        // "hi\n" compressed by gzip with a file name (FNAME), as `gzip` writes it
        let gz: [UInt8] = [0x1f, 0x8b, 0x08, 0x08, 0, 0, 0, 0, 0, 0x03, 0x61, 0x2e, 0x74, 0x78, 0x74, 0x00,
                           0xcb, 0xc8, 0xe4, 0x02, 0x00, 0x7a, 0x7a, 0x6f, 0xed, 0x03, 0x00, 0x00, 0x00]
        let payload = try XCTUnwrap(ImdbRatings.gzipPayload(Data(gz)))
        XCTAssertEqual([UInt8](payload), [0xcb, 0xc8, 0xe4, 0x02, 0x00])
        XCTAssertEqual([UInt8](try XCTUnwrap(ImdbRatings.gzipPayload((Data([0x55]) + Data(gz)).dropFirst(1)))), [0xcb, 0xc8, 0xe4, 0x02, 0x00], "a slice that does not start at 0")
        XCTAssertNil(ImdbRatings.gzipPayload(Data("tconst\taverageRating\tnumVotes\n".utf8)))
        XCTAssertNil(ImdbRatings.gzipPayload(Data(gz.prefix(12))))
    }
}
