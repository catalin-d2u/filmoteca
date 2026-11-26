import XCTest
@testable import HouseholdCore

final class SigningTests: XCTestCase {
    let tz = TimeZone(identifier: "Europe/Bucharest")!

    /// A provisioning profile as Sideloadly makes it: binary signature bytes around an XML property list.
    func provision(_ expiry: String) -> Data {
        var d = Data([0x30, 0x80, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x07, 0x02, 0xa0, 0x80, 0x00, 0xff])
        d += Data("""
        <?xml version="1.0" encoding="UTF-8"?>
        <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
        <plist version="1.0"><dict><key>AppIDName</key><string>Filmoteca</string>
        <key>CreationDate</key><date>2026-11-24T12:20:00Z</date><key>ExpirationDate</key><date>\(expiry)</date>
        <key>TimeToLive</key><integer>7</integer></dict></plist>
        """.utf8)
        d += Data([0x00, 0x00, 0xa1, 0x82, 0x03, 0x00])
        return d
    }

    func testExpiryFromProvision() {
        let e = Signing.expiry(provision: provision("2026-12-01T12:20:00Z"))
        XCTAssertEqual(e, Date(timeIntervalSince1970: 1_796_127_600))   // 2026-12-01 12:20 UTC
        XCTAssertNil(Signing.expiry(provision: Data()))
        XCTAssertNil(Signing.expiry(provision: Data("<?xml no plist end".utf8)))
        XCTAssertNil(Signing.expiry(provision: Data("<?xml version=\"1.0\"?><plist><dict><key>x</key></plist>".utf8)))
        XCTAssertEqual(Signing.dateText(e!, timeZone: tz), "1 dec. 2026, 14:20")
    }

    func testNoticeOnlyDuringTheLastDay() {
        let e = Signing.expiry(provision: provision("2026-12-01T12:20:00Z"))!
        XCTAssertNil(Signing.notice(expiry: e, now: e.addingTimeInterval(-25 * 3600), timeZone: tz))
        XCTAssertEqual(Signing.notice(expiry: e, now: e.addingTimeInterval(-23 * 3600), timeZone: tz),
                       "Aplicația expiră mâine la 14:20. Reînnoiește-o cu Sideloadly de pe laptop, ca să pornească și după.")
        XCTAssertEqual(Signing.notice(expiry: e, now: e.addingTimeInterval(-2 * 3600), timeZone: tz)?.hasPrefix("Aplicația expiră azi la 14:20."), true)
        XCTAssertNil(Signing.notice(expiry: e, now: e.addingTimeInterval(60), timeZone: tz))
        XCTAssertNil(Signing.notice(expiry: nil, now: e, timeZone: tz))
    }

    func testEnglish() {
        let e = Signing.expiry(provision: provision("2026-12-01T12:20:00Z"))!
        XCTAssertEqual(Signing.dateText(e, timeZone: tz, english: true), "1 Dec 2026, 14:20")
        XCTAssertEqual(Signing.notice(expiry: e, now: e.addingTimeInterval(-23 * 3600), timeZone: tz, english: true),
                       "The app expires tomorrow at 14:20. Renew it with Sideloadly from the laptop so it keeps starting.")
        XCTAssertEqual(Signing.notice(expiry: e, now: e.addingTimeInterval(-2 * 3600), timeZone: tz, english: true)?.hasPrefix("The app expires today at 14:20."), true)
    }

    func testSubtitleLabelsInBothLanguages() {
        XCTAssertEqual(Subtitles.label("ro", ["forced"], "ass"), "Română (forțate) · stilizate")
        XCTAssertEqual(Subtitles.label("ro", ["forced"], "ass", english: true), "Română (forced) · styled")
        XCTAssertEqual(Subtitles.label(nil, [], "srt", english: true), "Unknown language")
    }
}
