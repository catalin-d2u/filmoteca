import XCTest
@testable import HouseholdCore

/// Which subtitle track the player turns on by itself: the viewer's remembered choice for the title, else Romanian.
final class SubtitleChoiceTests: XCTestCase {
    func testLanguageFromPlayerTrackNames() {
        XCTAssertEqual(Subtitles.langOfTrackName("Track 2 - [Romanian]"), "ro")
        XCTAssertEqual(Subtitles.langOfTrackName("Română · stilizate"), "ro")
        XCTAssertEqual(Subtitles.langOfTrackName("Romana - [Romanian]"), "ro")
        XCTAssertEqual(Subtitles.langOfTrackName("rum"), "ro")
        XCTAssertEqual(Subtitles.langOfTrackName("English (SDH)"), "en")
        XCTAssertEqual(Subtitles.langOfTrackName("Subtitrare de Ion - [Romanian]"), "ro")   // "de" is not German here
        XCTAssertNil(Subtitles.langOfTrackName("Track 1"))
        XCTAssertNil(Subtitles.langOfTrackName("Limbă necunoscută"))
    }

    let tracks: [(id: Int32, name: String)] = [(-1, "Dezactivate"), (2, "English - [English]"), (3, "Romanian (Forced) - [Romanian]"), (4, "Romanian - [Romanian]")]

    func testRomanianByDefaultSkippingForced() {
        XCTAssertEqual(Subtitles.chooseTrack(tracks, remembered: nil), 4)
    }
    func testEnglishWhenNoRomanian() {
        XCTAssertEqual(Subtitles.chooseTrack([(-1, "Dezactivate"), (2, "English"), (3, "English (Forced)")], remembered: nil), 2)
        XCTAssertNil(Subtitles.chooseTrack([(-1, "Dezactivate"), (4, "Français")], remembered: nil))
        XCTAssertNil(Subtitles.chooseTrack([], remembered: nil))
    }
    func testRegionTagsForcedOnlyAndOldOff() {
        XCTAssertEqual(Subtitles.langOf("en-US"), "en"); XCTAssertEqual(Subtitles.langOf("ro-RO"), "ro"); XCTAssertNil(Subtitles.langOf("pt-BR"))
        XCTAssertEqual(Subtitles.chooseTrack([(-1, "Dezactivate"), (3, "English (Forced)")], remembered: nil), 3)
        XCTAssertNil(Subtitles.rememberedChoice(sub: "off", at: 1795381200000))   // 2026-11-22 21:00 UTC
        XCTAssertEqual(Subtitles.rememberedChoice(sub: "off", at: 1795392000000), "off")
        XCTAssertEqual(Subtitles.rememberedChoice(sub: "en", at: 0), "en")
    }
    func testSharedPreferenceKeysMatchJavaScript() {
        XCTAssertEqual(Subtitles.prefKey("anime:fairy tail"), "u048962be237052a4984ab38f")   // node: subtitles.prefKey('anime:fairy tail')
        XCTAssertEqual(try Subtitles.prefCollection("profilea"), "prefs/profilea")
    }
    func testRememberedChoiceWins() {
        XCTAssertEqual(Subtitles.chooseTrack(tracks, remembered: "en"), 2)
        XCTAssertEqual(Subtitles.chooseTrack(tracks, remembered: "off"), -1)
        XCTAssertEqual(Subtitles.chooseTrack([(-1, "Dezactivate"), (5, "Track 1"), (6, "Track 2")], remembered: "name:Track 2"), 6)
        // remembered language missing in this episode: fall back to Romanian
        XCTAssertEqual(Subtitles.chooseTrack(tracks, remembered: "fr"), 4)
    }
    func testPreferenceRecorded() {
        XCTAssertEqual(Subtitles.preference(forTrackId: -1, name: "Dezactivate"), "off")
        XCTAssertEqual(Subtitles.preference(forTrackId: 4, name: "Romanian - [Romanian]"), "ro")
        XCTAssertEqual(Subtitles.preference(forTrackId: 6, name: "Track 2"), "name:Track 2")
    }
    func testSidecarFollowsRememberedChoice() {
        func t(_ lang: String?) -> SubtitleTrack { SubtitleTrack(name: "a.\(lang ?? "x").srt", dir: nil, lang: lang, flags: [], format: "srt", kind: "text", score: 1, label: "") }
        let side = [t("en"), t("ro")]
        XCTAssertEqual(Subtitles.pickSidecar(side, remembered: nil), 1)
        XCTAssertEqual(Subtitles.pickSidecar(side, remembered: "en"), 0)
        XCTAssertNil(Subtitles.pickSidecar(side, remembered: "off"))
    }
}
