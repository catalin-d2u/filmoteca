import Foundation

/// Sidecar discovery, Romanian-aware decoding and SRT/ASS/VTT parsing (port of core/src/subtitles.js).
/// On Apple the player (VLCKit) renders subtitles itself, including ASS styling via libass, so we hand it
/// a UTF-8 file: SRT is re-encoded and the ASS text is kept as is, so its styling survives.
public struct SubtitleTrack: Equatable, Codable, Hashable, Sendable {
    public var name: String, dir: String?, lang: String?, flags: [String], format: String, kind: String, score: Int, label: String
}
public struct Cue: Equatable { public var start: Int, end: Int, text: String }

public enum Subtitles {
    public static let extensions = ["srt", "ass", "ssa", "vtt", "sub", "idx", "sup"]
    static let langs: [(String, [String])] = [("ro", ["ro", "rum", "ron", "romanian", "romana", "română", "rom"]), ("en", ["en", "eng", "english", "engleza"]),
        ("hu", ["hu", "hun", "hungarian"]), ("fr", ["fr", "fre", "fra", "french"]), ("de", ["de", "ger", "deu", "german"]), ("es", ["es", "spa", "spanish"]),
        ("it", ["it", "ita", "italian"]), ("ja", ["ja", "jpn", "japanese"]), ("ru", ["ru", "rus", "russian"])]
    static let names = ["ro": "Română", "en": "English", "hu": "Magyar", "fr": "Français", "de": "Deutsch", "es": "Español", "it": "Italiano", "ja": "日本語", "ru": "Русский"]
    public static func langOf(_ tag: String) -> String? {
        let t = tag.lowercased().precomposedStringWithCanonicalMapping.trimmingCharacters(in: .whitespaces)
        if let l = langs.first(where: { $0.1.contains(t) })?.0 { return l }
        // BCP 47 with a region or script (en-US, ro-RO), as newer MKVs carry it
        if let r = t.range(of: "^[a-z]{2,3}(?=[-_][a-z0-9_-]+$)", options: .regularExpression) { return langOf(String(t[r])) }
        return nil
    }
    public static func kindOf(_ ext: String) -> String { ["sup", "idx", "sub"].contains(ext) ? "bitmap" : ["ass", "ssa"].contains(ext) ? "styled" : "text" }

    public static func findSidecars(video: String, siblings: [String], subsDir: [(dir: String, name: String)] = []) -> [SubtitleTrack] {
        let base = Naming.stripExt(video), lower = base.lowercased()
        let videosHere = siblings.filter(Naming.isVideo).count
        var out = [SubtitleTrack]()
        func consider(_ name: String, _ dir: String?, _ loose: Bool) {
            let e = Naming.ext(name); guard extensions.contains(e) else { return }
            if e == "sub" && siblings.contains(Naming.stripExt(name) + ".idx") { return }
            let sb = Naming.stripExt(name), sl = sb.lowercased()
            var tags: [String]
            if sl == lower { tags = [] }
            else if sl.hasPrefix(lower + ".") || sl.hasPrefix(lower + "_") || sl.hasPrefix(lower + " ") { tags = split(String(sb.dropFirst(base.count + 1))) }
            else if loose { tags = split(sb) } else { return }
            var lang: String? = nil, flags = [String]()
            for t in tags where !t.isEmpty {
                if lang == nil, let l = langOf(t) { lang = l }
                let f = ["forced": "forced", "sdh": "sdh", "cc": "sdh", "hi": "sdh", "default": "default"][t.lowercased()]
                if let f = f, !flags.contains(f) { flags.append(f) }
            }
            let score = (dir == nil ? 10 : 0) + (sl == lower ? 1 : 3) + (lang != nil ? 2 : 0) - (flags.contains("forced") ? 1 : 0)
            out.append(SubtitleTrack(name: name, dir: dir, lang: lang, flags: flags, format: e, kind: kindOf(e), score: score, label: label(lang, flags, e)))
        }
        siblings.forEach { consider($0, nil, false) }
        subsDir.forEach { consider($0.name, $0.dir, videosHere <= 1) }
        return out.sorted { $0.score != $1.score ? $0.score > $1.score : $0.name < $1.name }
    }
    static func split(_ s: String) -> [String] { s.components(separatedBy: CharacterSet(charactersIn: "._ -[]()")) }
    /// The name shown for a subtitle file, in Romanian or (english) in English.
    public static func label(_ lang: String?, _ flags: [String], _ format: String, english: Bool = false) -> String {
        var s = lang.flatMap { names[$0] } ?? (english ? "Unknown language" : "Limbă necunoscută")
        if flags.contains("forced") { s += english ? " (forced)" : " (forțate)" }
        if flags.contains("sdh") { s += " (SDH)" }
        if format == "ass" || format == "ssa" { s += english ? " · styled" : " · stilizate" }
        if kindOf(format) == "bitmap" { s += english ? " · picture (cannot be converted)" : " · imagine (nu se poate converti)" }
        return s
    }
    public static func pickDefault(_ tracks: [SubtitleTrack], prefs: [String] = ["ro", "en"]) -> Int? {
        for p in prefs { if let i = tracks.firstIndex(where: { $0.lang == p && $0.kind != "bitmap" && !$0.flags.contains("forced") }) { return i } }
        return nil
    }

    // MARK: choosing a track in the player
    /// Language of a track as the player names it: "Romanian", "Track 2 - [Română]", "rum", "Română · stilizate", "eng (SDH)".
    /// Whole words win over two-letter codes, so "Subtitrare de Ion" is not taken as German.
    public static func langOfTrackName(_ name: String) -> String? {
        let words = name.lowercased().precomposedStringWithCanonicalMapping.components(separatedBy: CharacterSet.letters.inverted).filter { !$0.isEmpty }
        for w in words where w.count >= 3 { if let l = langOf(w) { return l } }
        for w in words where w.count == 2 { if let l = langOf(w) { return l } }
        return nil
    }
    public static func isForcedTrackName(_ name: String) -> Bool {
        let n = name.lowercased().precomposedStringWithCanonicalMapping
        return n.contains("forced") || n.contains("forțate") || n.contains("fortate")
    }
    /// What to remember after the viewer picks a subtitle track: "off", a language code ("ro"), or "name:<track name>" when the language is unknown.
    public static func preference(forTrackId id: Int32, name: String) -> String {
        if id < 0 { return "off" }
        return langOfTrackName(name) ?? ("name:" + name)
    }
    /// The subtitle track to turn on. `remembered` is what the viewer chose earlier for this title (see `preference`),
    /// then `prefs` are tried in order. Returns -1 to turn subtitles off, a track id, or nil to leave the player's own choice.
    public static func chooseTrack(_ tracks: [(id: Int32, name: String)], remembered: String?, prefs: [String] = ["ro", "en"]) -> Int32? {
        let real = tracks.filter { $0.id >= 0 }
        if remembered == "off" { return -1 }
        if let r = remembered, r.hasPrefix("name:"), let t = real.first(where: { $0.name == String(r.dropFirst(5)) }) { return t.id }
        var order = [String]()
        for l in [remembered].compactMap({ $0 }) + prefs where !l.hasPrefix("name:") && !order.contains(l) { order.append(l) }
        for l in order {
            let same = real.filter { langOfTrackName($0.name) == l }
            if let t = same.first(where: { !isForcedTrackName($0.name) }) { return t.id }
        }
        // a "forced" track only when the language has nothing else (some files mark their only track as forced)
        for l in order { if let t = real.first(where: { langOfTrackName($0.name) == l }) { return t.id } }
        return nil
    }
    /// "Off" saved before 2026-11-22 23:00 UTC is not used (the TVs could not show subtitles inside MKV files before 0.3.2,
    /// so "off" was often the only choice there); a later "off" is a real choice. Same as subtitles.rememberedChoice in JS.
    public static let offValidFromMs: Double = 1795388400000
    public static func rememberedChoice(sub: String?, at: Double?) -> String? {
        guard let s = sub, !s.isEmpty else { return nil }
        if s == "off" && (at ?? 0) < offValidFromMs { return nil }
        return s
    }
    /// The choice for a title is shared through the stick (collection prefs/<profileId>), same keys as core/src/subtitles.js.
    public static func prefCollection(_ profileId: String) throws -> String {
        guard profileId.range(of: "^[a-z0-9]{4,32}$", options: .regularExpression) != nil else { throw CoreError.invalid("bad profileId") }
        return "prefs/" + profileId
    }
    public static func prefKey(_ titleKey: String) -> String { "u" + String(SHA256Hasher.hex(titleKey).prefix(24)) }
    /// The sidecar file to load as the active one, following the same rules (remembered choice first, then Romanian, then English).
    public static func pickSidecar(_ tracks: [SubtitleTrack], remembered: String?) -> Int? {
        if remembered == "off" { return nil }
        var prefs = ["ro", "en"]
        if let r = remembered, langs.contains(where: { $0.0 == r }) { prefs.removeAll { $0 == r }; prefs.insert(r, at: 0) }
        return pickDefault(tracks, prefs: prefs)
    }

    // MARK: decoding
    public static func decode(_ data: Data, hintLang: String? = nil) -> (text: String, encoding: String) {
        let b = [UInt8](data)
        if b.starts(with: [0xEF, 0xBB, 0xBF]) { return (String(decoding: b.dropFirst(3), as: UTF8.self), "utf-8-bom") }
        if b.starts(with: [0xFF, 0xFE]) { return (String(data: Data(b.dropFirst(2)), encoding: .utf16LittleEndian) ?? "", "utf-16le") }
        if b.starts(with: [0xFE, 0xFF]) { return (String(data: Data(b.dropFirst(2)), encoding: .utf16BigEndian) ?? "", "utf-16be") }
        if let s = String(data: data, encoding: .utf8) { return (s, "utf-8") }
        if let s = utf8CutInLastLetter(b) { return (s, "utf-8") }
        let cands: [(String, [UInt16])] = hintLang == "en" ? [("windows-1252", CodePages.windows_1252), ("windows-1250", CodePages.windows_1250)]
            : [("windows-1250", CodePages.windows_1250), ("iso-8859-16", CodePages.iso_8859_16), ("windows-1252", CodePages.windows_1252)]
        var best: (String, String, Double)? = nil
        for (order, c) in cands.enumerated() {
            let units = b.map { $0 < 0x80 ? UInt16($0) : c.1[Int($0) - 0x80] }
            let t = String(utf16CodeUnits: units, count: units.count)
            let good = t.filter { "ăâîșțşţĂÂÎȘȚŞŢ".contains($0) }.count, bad = t.filter { "ºþªÞãÃ".contains($0) }.count
            let score = (hintLang == "en" ? 0 : Double(good * 2 - bad * 3)) - Double(order) * 0.5 - Double(t.filter { $0 == "\u{FFFD}" }.count * 5)
            if best == nil || score > best!.2 { best = (t, c.0, score) }
        }
        return (best!.0, best!.1)
    }
    /// A UTF-8 file cut inside its last letter is still UTF-8: the half letter is dropped. Only when an earlier letter
    /// proves UTF-8 (a legacy file ending in "ă" looks the same). Same rule as decodeUtf8Strict in core/src/subtitles.js.
    static func utf8CutInLastLetter(_ b: [UInt8]) -> String? {
        guard let lead = b.indices.suffix(4).last(where: { b[$0] & 0xC0 != 0x80 }) else { return nil }
        let need = b[lead] & 0xE0 == 0xC0 ? 2 : b[lead] & 0xF0 == 0xE0 ? 3 : b[lead] & 0xF8 == 0xF0 ? 4 : 0
        guard need > 0, b.count - lead < need, b[..<lead].contains(where: { $0 >= 0x80 }) else { return nil }
        return String(data: Data(b[..<lead]), encoding: .utf8)
    }
    public static func fixRomanianCedilla(_ s: String) -> String {
        s.replacingOccurrences(of: "ş", with: "ș").replacingOccurrences(of: "Ş", with: "Ș").replacingOccurrences(of: "ţ", with: "ț").replacingOccurrences(of: "Ţ", with: "Ț")
    }
    /// Bytes of a sidecar -> UTF-8 file contents for VLCKit (SRT normalised, ASS untouched apart from encoding).
    public static func utf8ForPlayer(_ data: Data, format: String, lang: String?) -> (data: Data, encoding: String) {
        var (text, enc) = decode(data, hintLang: lang)
        if lang == "ro" { text = fixRomanianCedilla(text) }
        return (text.data(using: .utf8)!, enc)
    }
    public static func parseTime(_ t: String) -> Int? {
        guard let m = Naming.match(#"^\s*(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?\s*$"#, t),
              let h = Int(m[1] ?? "0"), h < 100_000, let mi = m[2].flatMap({ Int($0) }), let s = m[3].flatMap({ Int($0) }) else { return nil }   // hours: a broken line can hold any number of digits
        let ms = m[4].flatMap { Int(($0 + "00").prefix(3)) } ?? 0
        return ((h * 60 + mi) * 60 + s) * 1000 + ms
    }
    public static func parseSrt(_ text: String) -> [Cue] {
        let blocks = text.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n").components(separatedBy: "\n\n")
        var cues = [Cue]()
        for b in blocks {
            let lines = b.components(separatedBy: "\n").enumerated().filter { $0.offset > 0 || !$0.element.trimmingCharacters(in: .whitespaces).isEmpty }.map { $0.element }
            guard let ti = lines.prefix(3).firstIndex(where: { $0.contains("-->") }) else { continue }
            let parts = lines[ti].components(separatedBy: "-->")
            guard parts.count == 2, let s = parseTime(parts[0]), let e = parseTime(parts[1].trimmingCharacters(in: .whitespaces).components(separatedBy: " ")[0]) else { continue }
            let body = Naming.replace(#"\{\\[^}]*\}"#, lines[(ti + 1)...].joined(separator: "\n"), "").trimmingCharacters(in: .whitespacesAndNewlines)
            if !body.isEmpty { cues.append(Cue(start: s, end: e > s ? e : s + 2000, text: body)) }
        }
        return sortCues(cues)
    }
    /// Files edited by hand often have lines out of order; players look lines up by time, so they are sorted (stable).
    public static func sortCues(_ cues: [Cue]) -> [Cue] {
        cues.enumerated().sorted { $0.element.start != $1.element.start ? $0.element.start < $1.element.start : $0.offset < $1.offset }.map { $0.element }
    }
}
