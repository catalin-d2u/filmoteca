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
    static func parse(_ data: Data) -> XNode { let b = TreeBuilder(); b.stack = [b.root]; let p = XMLParser(data: data); p.delegate = b; p.parse(); return b.root }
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
    public static func resolve(_ base: String, _ rel: String) -> String {
        if rel.lowercased().hasPrefix("http") { return rel }
        return URL(string: rel, relativeTo: URL(string: base))?.absoluteString ?? rel
    }
    public static func parseDescription(_ data: Data, location: String) throws -> DlnaServer {
        let doc = TreeBuilder.parse(data)
        let base = doc.first("URLBase")?.text.trimmingCharacters(in: .whitespacesAndNewlines).nonEmpty ?? location
        guard let svc = doc.all("service").first(where: { ($0.kid("serviceType")?.text ?? "").hasPrefix("urn:schemas-upnp-org:service:ContentDirectory:") }),
              let ctl = svc.kid("controlURL")?.text.trimmingCharacters(in: .whitespacesAndNewlines) else { throw CoreError.notFound("Serverul nu are ContentDirectory") }
        return DlnaServer(location: location, friendlyName: doc.first("friendlyName")?.text, controlURL: resolve(base, ctl), serviceType: svc.kid("serviceType")!.text.trimmingCharacters(in: .whitespaces))
    }
    public static func browseRequest(_ s: DlnaServer, objectId: String, start: Int = 0, count: Int = 200) -> URLRequest {
        var r = URLRequest(url: URL(string: s.controlURL)!, timeoutInterval: 15)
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
        return (cs, its, Int(soap.first("NumberReturned")?.text ?? "") ?? 0, Int(soap.first("TotalMatches")?.text ?? "") ?? 0)
    }
    public static func parseDuration(_ s: String) -> Int? {
        let p = s.split(separator: ":"); guard p.count == 3, let h = Int(p[0]), let m = Int(p[1]), let sec = Double(p[2]) else { return nil }
        return (h * 3600 + m * 60) * 1000 + Int((sec * 1000).rounded())
    }
}
extension String { var nonEmpty: String? { isEmpty ? nil : self } }
