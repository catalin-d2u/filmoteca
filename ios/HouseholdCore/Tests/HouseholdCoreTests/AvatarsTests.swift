import XCTest
@testable import HouseholdCore

/// Same cases as core/test/core.test.js "avatars: faces, old animal ids, a new profile gets an unused face and colour".
final class AvatarsTests: XCTestCase {
    func testFacesAndOldIds() {
        XCTAssertEqual(Avatars.ids.count, 12)
        for id in Avatars.ids { XCTAssertEqual(Avatars.resolve(id), id); XCTAssertNotNil(Avatars.names[id], id) }
        XCTAssertEqual(["fox", "owl", "cat", "panda", "robot", "rocket", "star", "wave", "leaf", "moon"].map { Avatars.resolve($0) },
                       ["smile", "glasses", "cat", "bear", "robot", "cool", "stars", "grin", "wink", "sleepy"])
        for x in ["", "toString", "__proto__", "<b>"] { XCTAssertEqual(Avatars.resolve(x), "smile", x) }
        XCTAssertEqual(Avatars.resolve(nil), "smile")
    }

    func testSuggest() {
        let c = Avatars.colors
        XCTAssertTrue(Avatars.suggest([]) == ("smile", c[0]))
        let some: [Record] = [["avatar": "fox", "color": c[0]], ["avatar": "grin", "color": c[2]], ["avatar": "wink", "color": c[1], "deleted": true]]
        XCTAssertTrue(Avatars.suggest(some) == ("wink", c[1]), "the old fox is the smile; a deleted profile frees its face")
        var all: [Record] = Avatars.ids.enumerated().map { ["avatar": $0.element, "color": c[$0.offset % c.count]] }
        all.append(["avatar": "smile", "color": c[4]])
        XCTAssertTrue(Avatars.suggest(all) == ("grin", c[5]), "all taken: the one used least")
    }
}
