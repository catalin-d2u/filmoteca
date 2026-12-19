import XCTest
@testable import HouseholdCore

/// Same cases as core/test/core.test.js "avatars: faces, old animal ids, a new profile gets an unused face and colour".
final class AvatarsTests: XCTestCase {
    func testFacesAndOldIds() {
        XCTAssertEqual(Avatars.ids.count, 24)
        XCTAssertEqual(Array(Avatars.ids.prefix(12)), Avatars.pics, "the pictures come first")
        XCTAssertTrue(Avatars.isPic("cozy-cat")); XCTAssertFalse(Avatars.isPic("cat")); XCTAssertFalse(Avatars.isPic(nil))
        XCTAssertEqual(Avatars.resolve("cozy-nope"), "smile")
        for id in Avatars.ids { XCTAssertEqual(Avatars.resolve(id), id); XCTAssertNotNil(Avatars.names[id], id) }
        XCTAssertEqual(["fox", "owl", "cat", "panda", "robot", "rocket", "star", "wave", "leaf", "moon"].map { Avatars.resolve($0) },
                       ["smile", "glasses", "cat", "bear", "robot", "cool", "stars", "grin", "wink", "sleepy"])
        for x in ["", "toString", "__proto__", "<b>"] { XCTAssertEqual(Avatars.resolve(x), "smile", x) }
        XCTAssertEqual(Avatars.resolve(nil), "smile")
    }

    func testWinter() {
        var cal = Calendar(identifier: .gregorian); cal.timeZone = TimeZone(identifier: "Europe/Bucharest")!
        func day(_ y: Int, _ m: Int, _ d: Int) -> Date { cal.date(from: DateComponents(year: y, month: m, day: d, hour: 12))! }
        XCTAssertEqual([day(2026, 12, 1), day(2027, 1, 15), day(2027, 1, 16), day(2026, 11, 30)].map { Avatars.winterOn($0, calendar: cal) }, [true, true, false, false])
        XCTAssertEqual(Avatars.assetName("cozy-fox", on: day(2026, 12, 24)), "Avatar-cozy-fox-winter")
        XCTAssertEqual(Avatars.assetName("cozy-hamster", on: day(2027, 1, 10)), "Avatar-cozy-hamster-winter")
        XCTAssertEqual(Avatars.winter, Avatars.pics)
        XCTAssertEqual(Avatars.assetName("smile", on: day(2026, 12, 24)), "Avatar-smile")
        XCTAssertEqual(Avatars.assetName("cozy-cat", on: day(2027, 2, 1)), "Avatar-cozy-cat")
        for id in Avatars.winter { XCTAssertTrue(Avatars.pics.contains(id), id) }
    }

    func testSuggest() {
        let c = Avatars.colors
        XCTAssertTrue(Avatars.suggest([]) == ("cozy-cat", c[0]))
        let some: [Record] = [["avatar": "cozy-cat", "color": c[0]], ["avatar": "fox", "color": c[2]], ["avatar": "cozy-fox", "color": c[1], "deleted": true]]
        XCTAssertTrue(Avatars.suggest(some) == ("cozy-fox", c[1]), "a deleted profile frees its picture")
        var all: [Record] = Avatars.ids.enumerated().map { ["avatar": $0.element, "color": c[$0.offset % c.count]] }
        all.append(["avatar": "cozy-cat", "color": c[0]]); all.append(["avatar": "smile", "color": c[4]])
        XCTAssertTrue(Avatars.suggest(all) == ("cozy-fox", c[1]), "all taken: the one used least")
    }
}
