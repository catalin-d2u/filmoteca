import SwiftUI
import HouseholdCore

@main
struct FilmotecaApp: App {
    @StateObject var model = AppModel()
    var body: some Scene {
        WindowGroup { RootView().environmentObject(model).preferredColorScheme(.dark).tint(Color(red: 0.96, green: 0.71, blue: 0.27)) }
    }
}

struct RootView: View {
    @EnvironmentObject var model: AppModel
    @State var connected = false
    @State var error: String? = nil
    var body: some View {
        NavigationStack {
            Group {
                if !model.isConfigured { SetupView(onDone: { Task { await boot() } }) }
                else if model.profile == nil { ProfilePickerView() }
                else { HomeView() }
            }
            .overlay(alignment: .bottom) { if let e = error { Text(e).font(.footnote).padding(10).background(.red.opacity(0.8), in: Capsule()).padding() } }
        }
        .task { await boot() }
    }
    func boot() async {
        guard model.isConfigured else { return }
        do { try await model.connect(); error = nil; await model.loadProfiles() } catch { self.error = "Nu mă pot conecta la stick: \(Redact.redact(error.localizedDescription))" }
    }
}

struct SetupView: View {
    @EnvironmentObject var model: AppModel
    var onDone: () -> Void
    @State var host = ""
    @State var share = ""
    @State var root = ""
    @State var user = ""
    @State var pass = ""
    @State var dlna = ""
    @State var label = ""
    @State var test = ""
    var body: some View {
        Form {
            Section("Folder partajat pe router (SMB)") {
                TextField("Adresa routerului, ex. 192.168.0.1", text: $host).keyboardType(.URL).textInputAutocapitalization(.never)
                TextField("Nume partajare / volum, ex. sda1", text: $share).textInputAutocapitalization(.never)
                TextField("Subfolder (opțional)", text: $root).textInputAutocapitalization(.never)
                TextField("Utilizator", text: $user).textInputAutocapitalization(.never)
                SecureField("Parolă (se păstrează în Keychain)", text: $pass)
            }
            Section("Server media DLNA (opțional pe iPhone/iPad)") {
                TextField("URL descriere, ex. http://192.168.0.1:8200/rootDesc.xml", text: $dlna).keyboardType(.URL).textInputAutocapitalization(.never)
                Text("Dacă îl lași gol, aplicația preia adresa salvată de televizor în folderul partajat.").font(.footnote).foregroundStyle(.secondary)
            }
            Section("Acest dispozitiv") { TextField("Nume, ex. iPad sufragerie", text: $label) }
            Section {
                Button("Testează conexiunea") { Task { await apply(); do { try await model.connect(); test = "✓ Conectat" } catch { test = Redact.redact(error.localizedDescription) } } }
                if !test.isEmpty { Text(test).font(.footnote) }
                Button("Salvează") { Task { await apply(); onDone() } }.bold()
            }
        }
        .navigationTitle("Configurare")
        .onAppear { host = model.share.host; share = model.share.share; root = model.share.root; user = model.share.username; pass = model.password; dlna = model.dlnaLocation; label = model.deviceLabel }
    }
    func apply() async {
        model.share = .init(host: host.trimmingCharacters(in: .whitespaces), share: share.trimmingCharacters(in: .whitespaces), root: root, username: user, domain: "WORKGROUP")
        model.password = pass; model.dlnaLocation = dlna; model.deviceLabel = label
    }
}

let avatarEmoji = ["fox": "🦊", "owl": "🦉", "cat": "🐱", "panda": "🐼", "robot": "🤖", "rocket": "🚀", "star": "⭐", "wave": "🌊", "leaf": "🍃", "moon": "🌙"]
func color(_ hex: String?) -> Color {
    guard let h = hex, h.count == 7, let v = Int(h.dropFirst(), radix: 16) else { return .gray }
    return Color(red: Double((v >> 16) & 255) / 255, green: Double((v >> 8) & 255) / 255, blue: Double(v & 255) / 255)
}

struct ProfilePickerView: View {
    @EnvironmentObject var model: AppModel
    @State var creating = false
    @State var name = ""
    @State var avatar = "fox"
    var body: some View {
        VStack(spacing: 30) {
            Text("Cine se uită?").font(.largeTitle.bold())
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 130))], spacing: 24) {
                ForEach(model.profiles.indices, id: \.self) { i in
                    let p = model.profiles[i]
                    Button { Task { await model.select(p) } } label: {
                        VStack { Text(avatarEmoji[p["avatar"] as? String ?? ""] ?? "🙂").font(.system(size: 64)).frame(width: 110, height: 110).background(color(p["color"] as? String), in: Circle())
                            Text(p["name"] as? String ?? "").foregroundStyle(.primary) }
                    }
                }
                Button { creating = true } label: { VStack { Image(systemName: "plus").font(.system(size: 44)).frame(width: 110, height: 110).background(.gray.opacity(0.3), in: Circle()); Text("Profil nou") } }
            }.padding()
            if !model.status.isEmpty { Text(model.status).font(.footnote).foregroundStyle(.orange) }
            NavigationLink("Diagnostic") { DiagnosticsView() }.font(.footnote)
        }
        .padding()
        .sheet(isPresented: $creating) {
            NavigationStack {
                Form {
                    TextField("Nume", text: $name)
                    Picker("Avatar", selection: $avatar) { ForEach(Array(avatarEmoji.keys).sorted(), id: \.self) { Text(avatarEmoji[$0]!).tag($0) } }.pickerStyle(.wheel)
                }
                .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Creează") { Task { try? await model.createProfile(name: name, avatar: avatar, color: ["#e5484d", "#f76b15", "#46a758", "#3e63dd", "#8e4ec6"][model.profiles.count % 5]); creating = false; name = "" } }.disabled(name.isEmpty) }
                    ToolbarItem(placement: .cancellationAction) { Button("Renunță") { creating = false } } }
            }
        }
        .task { await model.loadProfiles() }
    }
}
