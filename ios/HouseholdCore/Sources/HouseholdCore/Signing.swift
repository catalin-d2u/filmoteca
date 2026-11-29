import Foundation

/// When the installed app stops starting. An app signed with a free Apple ID (Sideloadly) carries a provisioning profile,
/// embedded.mobileprovision: a signed blob with a property list inside whose ExpirationDate is that moment, 7 days after
/// signing. The app shows it in Diagnostic and warns on the home screen during the last day.
public enum Signing {
    /// ExpirationDate from embedded.mobileprovision; nil when there is none (simulator, App Store, damaged file).
    public static func expiry(provision d: Data) -> Date? {
        guard let start = d.range(of: Data("<?xml".utf8)),
              let end = d.range(of: Data("</plist>".utf8), in: start.lowerBound..<d.endIndex) else { return nil }
        let plist = d.subdata(in: start.lowerBound..<end.upperBound)
        guard let obj = try? PropertyListSerialization.propertyList(from: plist, options: [], format: nil) as? [String: Any] else { return nil }
        return obj["ExpirationDate"] as? Date
    }

    /// "Aplicația expiră mâine la 14:20. …" during the last 24 hours before `expiry`; nil before that or once it passed.
    public static func notice(expiry: Date?, now: Date, timeZone: TimeZone = .current, english: Bool = false) -> String? {
        guard let expiry, expiry > now, expiry.timeIntervalSince(now) <= 24 * 3600 else { return nil }
        var cal = Calendar(identifier: .gregorian); cal.timeZone = timeZone
        let today = cal.isDate(expiry, inSameDayAs: now)
        let c = cal.dateComponents([.hour, .minute], from: expiry)
        let time = String(format: "%02d:%02d", c.hour ?? 0, c.minute ?? 0)
        if english { return "The app expires \(today ? "today" : "tomorrow") at \(time). Renew it with Sideloadly from the laptop so it keeps starting." }
        return "Aplicația expiră \(today ? "azi" : "mâine") la \(time). Reînnoiește-o cu Sideloadly de pe laptop, ca să pornească și după."
    }

    /// "1 dec. 2026, 14:20" for Diagnostic (English: "1 Dec 2026, 14:20").
    public static func dateText(_ d: Date, timeZone: TimeZone = .current, english: Bool = false) -> String {
        var cal = Calendar(identifier: .gregorian); cal.timeZone = timeZone
        let c = cal.dateComponents([.year, .month, .day, .hour, .minute], from: d)
        let months = english ? ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] : ["ian.", "feb.", "mar.", "apr.", "mai", "iun.", "iul.", "aug.", "sept.", "oct.", "nov.", "dec."]
        return String(format: "%d %@ %d, %02d:%02d", c.day ?? 0, months[max(0, min(11, (c.month ?? 1) - 1))], c.year ?? 0, c.hour ?? 0, c.minute ?? 0)
    }
}
