import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// UPnP/DLNA ContentDirectory client (port of core/src/dlna.js). Uses only URLs the server advertises.
public struct DlnaServer: Codable, Equatable, Sendable { public var location: String, friendlyName: String?, controlURL: String, serviceType: String }
public struct DlnaContainer: Equatable, Sendable { public var id: String, title: String }
public struct DlnaItem: Equatable, Sendable { public var id: String, title: String, url: String, size: Int64?, durationMs: Int?, mime: String, captions: [String] }

/// Element tree (names and attribute keys as local names, without the namespace prefix).
final class XNode { var name: String; var qname: String; var attrs: [String: String]; var children = [XNode](); var text = ""
    init(_ q: String, _ a: [String: String]) { qname = q; name = MiniXML.local(q); attrs = a }
    func all(_ n: String) -> [XNode] { children.flatMap { ($0.name == n ? [$0] : []) + $0.all(n) } }
    func first(_ n: String) -> XNode? { for c in children { if c.name == n { return c }; if let d = c.first(n) { return d } }; return nil }
    func kid(_ n: String) -> XNode? { children.first { $0.name == n } }
    func kids(_ n: String) -> [XNode] { children.filter { $0.name == n } }
}

/// Tiny XML reader, a line-by-line port of core/src/xml.js, so the phone reads a media server's answers exactly as
/// the TV does. It replaces Foundation's XMLParser, which on Linux stopped the whole process on some damaged answers
/// (an element name that is not UTF-8, a null pointer inside libxml2's callbacks). It never fails: damaged input gives
/// a partial tree.
enum MiniXML {
    static func local(_ name: String) -> String {
        let u = name.unicodeScalars
        guard let i = u.firstIndex(of: ":") else { return name }
        return String(u[u.index(after: i)...])
    }
    static func text(_ data: Data) -> String {
        let b = [UInt8](data.prefix(2))
        if b == [0xFF, 0xFE] || b == [0xFE, 0xFF], let s = String(data: data, encoding: .utf16) { return s }
        return String(decoding: data, as: UTF8.self)   // bytes that are not UTF-8 become U+FFFD
    }
    static func parse(_ data: Data) -> XNode { parse(text(data)) }

    typealias U = [Unicode.Scalar]
    static func str(_ u: U, _ a: Int, _ b: Int) -> String {
        let lo = max(0, min(a, u.count)), hi = max(lo, min(b, u.count))
        var v = String.UnicodeScalarView(); v.append(contentsOf: u[lo..<hi]); return String(v)
    }
    static func index(_ u: U, _ pat: String, from: Int) -> Int? {
        let p = Array(pat.unicodeScalars)
        guard !p.isEmpty, from >= 0, u.count >= p.count else { return nil }
        var i = from
        while i + p.count <= u.count {
            if u[i] == p[0] { var ok = true; for k in 1..<p.count where u[i + k] != p[k] { ok = false; break }; if ok { return i } }
            i += 1
        }
        return nil
    }
    static func starts(_ u: U, _ at: Int, _ pat: String) -> Bool {
        let p = Array(pat.unicodeScalars)
        guard at >= 0, at + p.count <= u.count else { return false }
        for k in 0..<p.count where u[at + k] != p[k] { return false }
        return true
    }
    /// JavaScript's \s, exactly (it differs from Unicode White_Space: U+FEFF is in, U+0085 is out).
    static func isSpace(_ c: Unicode.Scalar) -> Bool {
        switch c.value {
        case 0x09...0x0D, 0x20, 0xA0, 0x1680, 0x2000...0x200A, 0x2028, 0x2029, 0x202F, 0x205F, 0x3000, 0xFEFF: return true
        default: return false
        }
    }
    static func trim(_ u: U) -> String {
        var a = 0, b = u.count
        while a < b, isSpace(u[a]) { a += 1 }
        while b > a, isSpace(u[b - 1]) { b -= 1 }
        return str(u, a, b)
    }
    static func isDigit(_ c: Unicode.Scalar) -> Bool { c.value >= 48 && c.value <= 57 }
    static func isHex(_ c: Unicode.Scalar) -> Bool { isDigit(c) || (c.value >= 65 && c.value <= 70) || (c.value >= 97 && c.value <= 102) }

    /// &lt; &gt; &amp; &quot; &apos; and numeric references (/&(#x[0-9a-fA-F]+|#\d+|lt|gt|amp|quot|apos);/ in xml.js);
    /// anything else stays as written. A number that is not a character becomes U+FFFD.
    static func decodeEntities(_ s: String) -> String {
        guard s.unicodeScalars.contains("&") else { return s }
        let u = Array(s.unicodeScalars), n = u.count
        var out = String.UnicodeScalarView(), i = 0
        while i < n {
            guard u[i] == "&" else { out.append(u[i]); i += 1; continue }
            var rep: Unicode.Scalar?, next = i + 1
            if i + 1 < n, u[i + 1] == "#" {
                let hex = i + 2 < n && u[i + 2] == "x"
                var j = i + (hex ? 3 : 2)
                let d0 = j
                while j < n, hex ? isHex(u[j]) : isDigit(u[j]) { j += 1 }
                if j > d0, j < n, u[j] == ";" {
                    rep = UInt32(str(u, d0, j), radix: hex ? 16 : 10).flatMap(Unicode.Scalar.init) ?? "\u{FFFD}"
                    next = j + 1
                }
            } else {
                for (name, ch) in [("lt;", "<"), ("gt;", ">"), ("amp;", "&"), ("quot;", "\""), ("apos;", "'")] as [(String, Unicode.Scalar)] where starts(u, i + 1, name) {
                    rep = ch; next = i + 1 + name.unicodeScalars.count; break
                }
            }
            if let r = rep { out.append(r); i = next } else { out.append(u[i]); i += 1 }
        }
        return String(out)
    }

    static func parse(_ src: String) -> XNode {
        let u = Array(src.unicodeScalars), n = u.count
        let root = XNode("#doc", [:])
        var stack = [root], i = 0
        while i < n {
            guard let lt = index(u, "<", from: i) else { stack[stack.count - 1].text += decodeEntities(str(u, i, n)); break }
            if lt > i { stack[stack.count - 1].text += decodeEntities(str(u, i, lt)) }
            if starts(u, lt, "<!--") { i = index(u, "-->", from: lt).map { $0 + 3 } ?? n; continue }
            if starts(u, lt, "<![CDATA[") {
                let ce = index(u, "]]>", from: lt)
                stack[stack.count - 1].text += str(u, lt + 9, ce ?? n)
                i = ce.map { $0 + 3 } ?? n; continue
            }
            if lt + 1 < n, u[lt + 1] == "?" || u[lt + 1] == "!" { i = index(u, ">", from: lt).map { $0 + 1 } ?? n; continue }
            var gt = lt, q: Unicode.Scalar? = nil
            while true {
                gt += 1
                if gt >= n { break }
                let c = u[gt]
                if let qq = q { if c == qq { q = nil } } else if c == "\"" || c == "'" { q = c } else if c == ">" { break }
            }
            var tag = Array(u[(lt + 1)..<min(gt, n)])
            i = gt + 1
            if tag.first == "/" {
                let nm = trim(Array(tag[1...]))
                var k = stack.count - 1
                while k > 0 { if stack[k].qname.unicodeScalars.elementsEqual(nm.unicodeScalars) { stack.removeLast(stack.count - k); break }; k -= 1 }
                continue
            }
            let selfClose = tag.last == "/"
            if selfClose { tag.removeLast() }
            var nameEnd = 0
            while nameEnd < tag.count, !isSpace(tag[nameEnd]) { nameEnd += 1 }
            guard nameEnd > 0 else { continue }
            let el = XNode(str(tag, 0, nameEnd), attributes(tag, from: nameEnd))
            stack[stack.count - 1].children.append(el)
            if !selfClose { stack.append(el) }
        }
        return root
    }
    /// The attribute regex of xml.js, /([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g, applied the same way.
    static func attributes(_ t: U, from: Int) -> [String: String] {
        var out = [String: String](), p = from
        while p < t.count {
            var e = p
            while e < t.count, !isSpace(t[e]), t[e] != "=" { e += 1 }
            guard e > p else { p += 1; continue }
            var j = e
            while j < t.count, isSpace(t[j]) { j += 1 }
            guard j < t.count, t[j] == "=" else { p = e; continue }
            j += 1
            while j < t.count, isSpace(t[j]) { j += 1 }
            guard j < t.count, t[j] == "\"" || t[j] == "'" else { p = e; continue }
            let quote = t[j]
            var close = j + 1
            while close < t.count, t[close] != quote { close += 1 }
            guard close < t.count else { p = e; continue }
            out[local(str(t, p, e))] = decodeEntities(str(t, j + 1, close))
            p = close + 1
        }
        return out
    }
}

public enum DLNA {
    public static let cds = "urn:schemas-upnp-org:service:ContentDirectory:1"
    static func isHttp(_ s: String) -> Bool { s.range(of: "^https?://[^/?#\\s]+[^\\s]*$", options: [.regularExpression, .caseInsensitive]) != nil && URL(string: s) != nil }
    /// Same rules as resolveUrl in core/src/dlna.js; throws instead of giving an address nothing can open.
    public static func resolve(_ base: String, _ rel: String) throws -> String {
        let r = rel.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !r.isEmpty else { throw CoreError.invalid("missing URL in the media server description") }
        if r.lowercased().hasPrefix("http://") || r.lowercased().hasPrefix("https://") {
            guard isHttp(r) else { throw CoreError.invalid("bad URL in the media server description") }
            return r
        }
        guard isHttp(base), let b = URL(string: base), let u = URL(string: r, relativeTo: b)?.absoluteString, isHttp(u) else { throw CoreError.invalid("bad URL in the media server description") }
        return u
    }
    public static func parseDescription(_ data: Data, location: String) throws -> DlnaServer {
        let doc = MiniXML.parse(data)
        let given = doc.first("URLBase")?.text.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let base = isHttp(given) ? given : location   // a URLBase that is not an address is ignored
        // the first ContentDirectory that names its control address (some servers list an empty one first)
        for svc in doc.all("service") {
            let type = (svc.kid("serviceType")?.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            guard type.hasPrefix("urn:schemas-upnp-org:service:ContentDirectory:"),
                  let ctl = svc.kid("controlURL")?.text.trimmingCharacters(in: .whitespacesAndNewlines), !ctl.isEmpty else { continue }
            return DlnaServer(location: location, friendlyName: doc.first("friendlyName")?.text, controlURL: try resolve(base, ctl), serviceType: type)
        }
        throw CoreError.notFound("Serverul nu are ContentDirectory")
    }
    public static func browseRequest(_ s: DlnaServer, objectId: String, start: Int = 0, count: Int = 200) throws -> URLRequest {
        guard isHttp(s.controlURL), let url = URL(string: s.controlURL) else { throw CoreError.invalid("bad control URL") }
        var r = URLRequest(url: url, timeoutInterval: 15)
        r.httpMethod = "POST"
        r.setValue("text/xml; charset=\"utf-8\"", forHTTPHeaderField: "Content-Type")
        r.setValue("\"\(s.serviceType)#Browse\"", forHTTPHeaderField: "SOAPACTION")
        let oid = objectId.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;")
        r.httpBody = ("<?xml version=\"1.0\" encoding=\"utf-8\"?><s:Envelope xmlns:s=\"http://schemas.xmlsoap.org/soap/envelope/\" s:encodingStyle=\"http://schemas.xmlsoap.org/soap/encoding/\"><s:Body><u:Browse xmlns:u=\"\(s.serviceType)\"><ObjectID>\(oid)</ObjectID><BrowseFlag>BrowseDirectChildren</BrowseFlag><Filter>*</Filter><StartingIndex>\(start)</StartingIndex><RequestedCount>\(count)</RequestedCount><SortCriteria></SortCriteria></u:Browse></s:Body></s:Envelope>").data(using: .utf8)
        return r
    }
    public static func parseBrowse(_ data: Data) throws -> (containers: [DlnaContainer], items: [DlnaItem], returned: Int, total: Int) {
        let soap = MiniXML.parse(data)
        if let f = soap.first("Fault") { throw CoreError.invalid("UPnP: " + (f.first("errorDescription")?.text ?? "fault")) }
        let didl = MiniXML.parse(soap.first("Result")?.text ?? "")
        let cs = didl.all("container").map { DlnaContainer(id: $0.attrs["id"] ?? "", title: $0.kid("title")?.text ?? "") }
        let its: [DlnaItem] = didl.all("item").compactMap { it in
            guard (it.kid("class")?.text ?? "object.item.videoItem").hasPrefix("object.item.videoItem") else { return nil }
            let res = it.kids("res").first { r in let mime = (r.attrs["protocolInfo"] ?? "").split(separator: ":").dropFirst(2).first.map(String.init) ?? ""; return !mime.hasPrefix("text/") && !mime.hasPrefix("image/") }
            guard let r = res else { return nil }
            let pi = (r.attrs["protocolInfo"] ?? "").components(separatedBy: ":")
            let caps = it.children.filter { $0.name.contains("CaptionInfo") }.map { $0.text.trimmingCharacters(in: .whitespacesAndNewlines) }
            return DlnaItem(id: it.attrs["id"] ?? "", title: it.kid("title")?.text ?? "", url: r.text.trimmingCharacters(in: .whitespacesAndNewlines),
                            size: r.attrs["size"].flatMap { Int64($0) }, durationMs: r.attrs["duration"].flatMap(parseDuration), mime: pi.count > 2 ? pi[2] : "", captions: caps)
        }
        func count(_ s: String?) -> Int { max(0, Int((s ?? "").trimmingCharacters(in: .whitespacesAndNewlines)) ?? 0) }
        return (cs, its, count(soap.first("NumberReturned")?.text), count(soap.first("TotalMatches")?.text))
    }
    /// "H:MM:SS(.fff)" from the server; nil for anything a real video could not last (and never an overflow).
    public static func parseDuration(_ s: String) -> Int? {
        let p = s.trimmingCharacters(in: .whitespaces).split(separator: ":", omittingEmptySubsequences: false)
        guard p.count == 3, let h = Int(p[0]), let m = Int(p[1]), let sec = Double(p[2]), sec.isFinite,
              (0...100_000).contains(h), (0..<100).contains(m), sec >= 0, sec < 100 else { return nil }   // like the TV: two digits each
        return (h * 3600 + m * 60) * 1000 + Int((sec * 1000).rounded())
    }
}
extension String { var nonEmpty: String? { isEmpty ? nil : self } }
