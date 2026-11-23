import Foundation
#if canImport(FoundationXML)
import FoundationXML
#endif
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// UPnP/DLNA ContentDirectory client (port of core/src/dlna.js). Uses only URLs the server advertises.
public struct DlnaServer: Codable, Equatable, Sendable { public var location: String, friendlyName: String?, controlURL: String, serviceType: String }
public struct DlnaContainer: Equatable, Sendable { public var id: String, title: String }
public struct DlnaItem: Equatable, Sendable { public var id: String, title: String, url: String, size: Int64?, durationMs: Int?, mime: String, captions: [String] }

/// Simple element tree from XMLParser (namespaces stripped to local names).
final class XNode { var name: String; var attrs: [String: String]; var children = [XNode](); var text = ""
    init(_ n: String, _ a: [String: String]) { name = n; attrs = a }
    func all(_ n: String) -> [XNode] { children.flatMap { ($0.name == n ? [$0] : []) + $0.all(n) } }
    func first(_ n: String) -> XNode? { for c in children { if c.name == n { return c }; if let d = c.first(n) { return d } }; return nil }
    func kid(_ n: String) -> XNode? { children.first { $0.name == n } }
    func kids(_ n: String) -> [XNode] { children.filter { $0.name == n } }
}
final class TreeBuilder: NSObject, XMLParserDelegate {
    let root = XNode("#doc", [:]); var stack: [XNode] = []
    /// Bytes that are not UTF-8 (a damaged answer) become U+FFFD first: Foundation's XMLParser on Linux stops the
    /// process on an element name that is not valid UTF-8. UTF-16 documents (with a byte order mark) are left alone.
    static func clean(_ data: Data) -> Data {
        let b = [UInt8](data.prefix(2))
        if b == [0xFF, 0xFE] || b == [0xFE, 0xFF] { return data }
        if String(data: data, encoding: .utf8) != nil { return data }
        return Data(String(decoding: data, as: UTF8.self).utf8)
    }
    static func parse(_ data: Data) -> XNode { let b = TreeBuilder(); b.stack = [b.root]; let p = XMLParser(data: clean(data)); p.delegate = b; p.parse(); return b.root }
    static func local(_ n: String) -> String { n.split(separator: ":").last.map(String.init) ?? n }
    func parser(_ parser: XMLParser, didStartElement e: String, namespaceURI: String?, qualifiedName q: String?, attributes a: [String: String] = [:]) {
        var attrs = [String: String](); a.forEach { attrs[TreeBuilder.local($0.key)] = $0.value }
        let n = XNode(TreeBuilder.local(e), attrs); stack.last!.children.append(n); stack.append(n)
    }
    func parser(_ parser: XMLParser, didEndElement e: String, namespaceURI: String?, qualifiedName q: String?) { if stack.count > 1 { stack.removeLast() } }
    func parser(_ parser: XMLParser, foundCharacters s: String) { stack.last!.text += s }
    func parser(_ parser: XMLParser, foundCDATA d: Data) { stack.last!.text += String(decoding: d, as: UTF8.self) }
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
        let doc = TreeBuilder.parse(data)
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
        let soap = TreeBuilder.parse(data)
        if let f = soap.first("Fault") { throw CoreError.invalid("UPnP: " + (f.first("errorDescription")?.text ?? "fault")) }
        let didl = TreeBuilder.parse((soap.first("Result")?.text ?? "").data(using: .utf8)!)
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
