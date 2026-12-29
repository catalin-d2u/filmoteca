import SwiftUI
import HouseholdCore

/// Resume accuracy samples, the cross-device write probe and a redacted report saved to the share.
@MainActor
final class Diagnostics: ObservableObject {
    static let shared = Diagnostics()
    @Published var lines: [String] = UserDefaults.standard.stringArray(forKey: "hh.diag.log") ?? []
    @Published var samples: [String] = UserDefaults.standard.stringArray(forKey: "hh.diag.samples") ?? []
    func log(_ s: String) {
        let t = ISO8601DateFormatter().string(from: Date()); lines.append(t + "  " + Redact.redact(s)); lines = Array(lines.suffix(300))
        UserDefaults.standard.set(lines, forKey: "hh.diag.log")
    }
    nonisolated func sample(itemId: String, targetMs: Int64, observedMs: Int64, firstFrameMs: Int) {
        Task { @MainActor in
            let diff = Double(observedMs - targetMs) / 1000
            let line = "\(ISO8601DateFormatter().string(from: Date())) \(UIDevice.current.model) target=\(Double(targetMs) / 1000) observed=\(Double(observedMs) / 1000) diff=\(String(format: "%.2f", diff)) firstFrameMs=\(firstFrameMs) \(abs(diff) <= 2 ? "PASS" : "FAIL")"
            self.samples.append(line); UserDefaults.standard.set(self.samples, forKey: "hh.diag.samples"); self.log("Resume sample: " + line)
        }
    }
    func report(_ m: AppModel) -> String {
        let expires: String = m.signingExpiry.map { ISO8601DateFormatter().string(from: $0) } ?? "none"
        var r: [String] = ["Filmoteca iOS diagnostic report", "generated: \(Date())", "device: \(m.deviceLabel) (\(m.deviceId)) \(UIDevice.current.model) \(UIDevice.current.systemName) \(UIDevice.current.systemVersion)",
                 "share: host=\(m.share.host) share=\(m.share.share) user=\(m.share.username.isEmpty ? "none" : "set")", "dlna: \(m.dlnaLocation)",
                 "library files: \(m.library.byItem.count)", "pending saves: \(m.pendingCount)",
                 "signature expires: \(expires)", "", "resume samples:"] + samples.map { "  " + $0 }
        r += ["", "log:"] + lines.map { "  " + $0 }
        return Redact.redact(r.joined(separator: "\n"))
    }
}

struct DiagnosticsView: View {
    @EnvironmentObject var model: AppModel
    @StateObject var d = Diagnostics.shared
    @State var code = ""
    var body: some View {
        List {
            Section(L("Dispozitiv", "Device")) {
                Text("\(UIDevice.current.model) · \(UIDevice.current.systemName) \(UIDevice.current.systemVersion)")
                Text(L("ID: \(model.deviceId) · salvări în așteptare: \(model.pendingCount)", "ID: \(model.deviceId) · saves waiting: \(model.pendingCount)")).font(.footnote)
            }
            Section(L("Aplicație", "App")) {
                Text("Filmoteca \(Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "?")")
                if let e = model.signingExpiry {
                    Text(L("Semnătura expiră: \(Signing.dateText(e))", "Signature expires: \(Signing.dateText(e, english: AppLanguage.isEnglish))"))
                    Text(L("După această dată aplicația nu mai pornește până o reinstalezi cu Sideloadly de pe laptop. Istoricul rămâne pe stick.", "After this date the app no longer starts until you reinstall it with Sideloadly from the laptop. The history stays on the stick.")).font(.footnote).foregroundStyle(.secondary)
                } else {
                    Text(L("Fără dată de expirare (simulator sau App Store)", "No expiry date (simulator or App Store)")).font(.footnote).foregroundStyle(.secondary)
                }
                if let t = model.scannedAt { Text(L("Ultima scanare pe acest dispozitiv: \(Signing.dateText(t))", "Last scan on this device: \(Signing.dateText(t, english: AppLanguage.isEnglish))")).font(.footnote) }
                if let miss = model.defaults.stringArray(forKey: "hh.scanMissed"), !miss.isEmpty {
                    Text(L("Nu au răspuns la ultima scanare:", "Did not answer at the last scan:") + "\n" + miss.joined(separator: "\n")).font(.footnote).foregroundStyle(.orange)
                }
            }
            Section(L("Probă de scriere între dispozitive", "Write probe between devices")) {
                TextField(L("Cod probă", "Probe code"), text: $code).textInputAutocapitalization(.characters)
                Button(L("1. Creează (pe acest dispozitiv)", "1. Create (on this device)")) { Task { await create() } }
                Button(L("2. Răspunde la cod (pe al doilea dispozitiv)", "2. Answer the code (on the second device)")) { Task { await answer() } }
                Button(L("3. Verifică și curăță (pe primul dispozitiv)", "3. Verify and clean up (on the first device)")) { Task { await verify() } }
            }
            Section(L("Raport", "Report")) {
                Button(L("Salvează raportul pe stick (HouseholdPlayer/diagnostics)", "Save the report on the stick (HouseholdPlayer/diagnostics)")) { Task { await saveReport() } }
                ShareLink(item: d.report(model)) { Label(L("Trimite raportul", "Share the report"), systemImage: "square.and.arrow.up") }
            }
            Section(L("Eșantioane reluare", "Resume samples")) { ForEach(d.samples.reversed(), id: \.self) { Text($0).font(.caption.monospaced()) } }
            Section(L("Jurnal", "Log")) { ForEach(d.lines.suffix(40).reversed(), id: \.self) { Text($0).font(.caption2.monospaced()) } }
        }.navigationTitle(L("Diagnostic", "Diagnostics"))
    }
    func key() -> String { "probe-" + code.lowercased() }
    func create() async {
        guard let s = model.store else { return d.log("Probe: not connected") }
        code = String(ProgressRules.randId(5).uppercased().map { "01OI".contains($0) ? "X" : $0 })
        do { _ = try await s.put("probe", key(), ["stage": "created", "by": model.deviceLabel]); let r = try await s.get("probe", key())
            d.log(r?["stage"] as? String == "created" ? "Probe created + reread OK. Code \(code)" : "Probe reread mismatch") } catch { d.log("Probe create failed: \(error.localizedDescription)") }
    }
    func answer() async {
        guard let s = model.store else { return }
        do { guard let r = try await s.get("probe", key()) else { return d.log("Probe \(code) not found") }
            _ = try await s.put("probe", key(), ["stage": "answered", "by": model.deviceLabel, "firstBy": r["by"] ?? ""]); d.log("Probe \(code): read + update OK") } catch { d.log("Probe answer failed: \(error.localizedDescription)") }
    }
    func verify() async {
        guard let s = model.store, let a = model.adapter else { return }
        do { guard let r = try await s.get("probe", key()), r["stage"] as? String == "answered" else { return d.log("Probe \(code): update from second device not visible yet") }
            for v in try await s.index("probe")[key()] ?? [] { try await a.remove(s.dir("probe") + "/" + RecordStore.fileName(key(), v)) }
            d.log("Probe \(code): update from \"\(r["by"] ?? "")\" visible, record cleaned up") } catch { d.log("Probe verify failed: \(error.localizedDescription)") }
    }
    func saveReport() async {
        guard let a = model.adapter else { return }
        let name = "HouseholdPlayer/diagnostics/\(model.deviceId)-\(Int(Date().timeIntervalSince1970)).txt"
        do { try await a.mkdirp("HouseholdPlayer/diagnostics"); try await a.writeNew(name, Data(d.report(model).utf8)); d.log("Report saved: \(name)") } catch { d.log("Report save failed: \(error.localizedDescription)") }
    }
}
