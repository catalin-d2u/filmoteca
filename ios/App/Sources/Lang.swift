import Foundation

/// The app's language, chosen per device in Settings: Română (the default) or English. Every text on screen goes
/// through L(ro, en). Subtitles keep their own language choice. Demo screenshots pass `-hh.lang en` at launch.
enum AppLanguage {
    static let key = "hh.lang"
    private(set) static var isEnglish = UserDefaults.standard.string(forKey: key) == "en"
    static var code: String { isEnglish ? "en" : "ro" }
    static func set(_ code: String) {
        UserDefaults.standard.set(code == "en" ? "en" : "ro", forKey: key)
        isEnglish = code == "en"
    }
}

/// The Romanian text, or the English one when the app is set to English.
func L(_ ro: String, _ en: String) -> String { AppLanguage.isEnglish ? en : ro }
