import SwiftUI
import HouseholdCore

@main
struct FilmotecaApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) var appDelegate
    @StateObject var model = AppModel()
    @StateObject var meta = MetaService()
    /// The launch picture zooming into the app (cold start only; not in the self-test).
    @State var intro = true
    init() {
        // A write to an SMB socket the router already closed (e.g. after the app was in the background)
        // must surface as an error that triggers a reconnect, not as SIGPIPE killing the app.
        signal(SIGPIPE, SIG_IGN)
    }
    var body: some Scene {
        WindowGroup {
            ZStack {
            #if DEBUG
            if SelfTestFlag.on { SelfTestView().preferredColorScheme(.dark) } else {
                RootView().environmentObject(model).environmentObject(meta).environmentObject(RecsModel.shared)
                    .preferredColorScheme(.dark).tint(Theme.accent)
            }
            #else
            RootView().environmentObject(model).environmentObject(meta).environmentObject(RecsModel.shared)
                .preferredColorScheme(.dark).tint(Theme.accent)
            #endif
                if intro && !Self.noIntro { LaunchIntro { intro = false }.zIndex(10) }
            }
            .background(Color("LaunchBg").ignoresSafeArea())
        }
    }
    static var noIntro: Bool {
        #if DEBUG
        if SelfTestFlag.on { return true }
        #endif
        return false
    }
}

struct RootView: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.scenePhase) var phase
    @State var wasInBackground = false
    @State var connected = false
    @State var error: String? = nil
    var body: some View {
        NavigationStack {
            Group {
                if !model.isConfigured { SetupView(onDone: { Task { await boot() } }) }
                else if model.profile == nil { ProfilePickerView() }
                else { MainTabs() }   // Acasă, Pentru tine, Descoperă, Lista mea
            }
            .overlay(alignment: .bottom) { if let e = error { Text(e).font(.footnote).padding(10).background(.red.opacity(0.8), in: Capsule()).padding() } }
        }
        .id(model.language)   // a new language draws every screen again
        .task {
            Reach.shared.onChange = { away in
                let wasAway = model.away
                model.reachChanged(away)
                if away { error = nil }
                else if wasAway && model.isConfigured {   // back home: the stick again (a session from before the trip is renewed first)
                    Task { if model.isConnected { await model.resumeFromBackground() } else { await boot(); await model.refreshProgress() } }
                }
            }
            await boot()
        }
        .onChange(of: phase) { _, p in
            if p == .background { wasInBackground = true }
            else if p == .active && wasInBackground { 
                wasInBackground = false
                // not connected yet: first started away (another Wi-Fi), now maybe home
                Task { if model.isConnected || !model.isConfigured { await model.resumeFromBackground() } else { await boot() } }
            }
            else if p == .active && model.isConfigured && !model.isConnected { Task { await boot() } }   // e.g. right after "Allow" for Local Network
        }
    }
    func boot() async {
        guard model.isConfigured, !AppModel.isDemo else { return }
        await model.loadProfiles()
        error = model.isConnected || Reach.shared.away ? nil : (model.status.isEmpty ? nil : model.status)   // away: said on the profile screen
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
            Section {
                Picker(L("Limba aplicației", "App language"), selection: $model.language) { Text("Română").tag("ro"); Text("English").tag("en") }.pickerStyle(.segmented)
            } header: { Text(L("Limba aplicației", "App language")) } footer: { Text(L("Doar pe acest dispozitiv. Subtitrările își păstrează alegerea separată.", "Only on this device. Subtitles keep their own choice.")) }
            Section(L("Folder partajat pe router (SMB)", "Shared folder on the router (SMB)")) {
                TextField(L("Adresa routerului, ex. 192.168.0.1", "Router address, e.g. 192.168.0.1"), text: $host).keyboardType(.URL).textInputAutocapitalization(.never)
                TextField(L("Nume partajare / volum, ex. sda1", "Share / volume name, e.g. sda1"), text: $share).textInputAutocapitalization(.never)
                TextField(L("Subfolder (opțional)", "Subfolder (optional)"), text: $root).textInputAutocapitalization(.never)
                TextField(L("Utilizator", "User name"), text: $user).textInputAutocapitalization(.never)
                SecureField(L("Parolă (se păstrează în Keychain)", "Password (kept in the Keychain)"), text: $pass)
            }
            Section(L("Server media DLNA (opțional pe iPhone/iPad)", "DLNA media server (optional on iPhone/iPad)")) {
                TextField(L("URL descriere, ex. http://192.168.0.1:8200/rootDesc.xml", "Description URL, e.g. http://192.168.0.1:8200/rootDesc.xml"), text: $dlna).keyboardType(.URL).textInputAutocapitalization(.never)
                Text(L("Dacă îl lași gol, aplicația preia adresa salvată de televizor în folderul partajat.", "If you leave it empty, the app takes the address the TV saved in the shared folder.")).font(.footnote).foregroundStyle(.secondary)
            }
            Section(L("Acest dispozitiv", "This device")) { TextField(L("Nume, ex. iPad sufragerie", "Name, e.g. living room iPad"), text: $label) }
            Section {
                Button(L("Testează conexiunea", "Test the connection")) { Task { await apply(); do { try await model.connect(); test = L("✓ Conectat", "✓ Connected") } catch { test = Redact.redact(error.localizedDescription) } } }
                if !test.isEmpty { Text(test).font(.footnote) }
                Button(L("Salvează", "Save")) { Task { await apply(); onDone() } }.bold()
            }
            Section(L("Despre", "About")) {
                Text(L("Descoperă, Pentru tine și Lista mea: liste, imagini și descrieri de la TMDB. Acest produs folosește API-ul TMDB, dar nu este aprobat sau certificat de TMDB. Recomandările anime: AniList. Cinema Craiova: programul vine de pe site-urile Inspire Cinema și Cineplexx (nu sunt parteneri ai aplicației).",
                       "Discover, For you and My list: lists, pictures and descriptions from TMDB. This product uses the TMDB API but is not endorsed or certified by TMDB. Anime suggestions: AniList. Craiova cinemas: the showtimes come from the Inspire Cinema and Cineplexx websites (not partners of this app)."))
                    .font(.footnote).foregroundStyle(.secondary)
                Text(L("Cheia TMDB se citește din HouseholdPlayer/tmdb-key.txt de pe stick (aceeași ca pe televizor).", "The TMDB key is read from HouseholdPlayer/tmdb-key.txt on the stick (the same as on the TV)."))
                    .font(.footnote).foregroundStyle(.secondary)
            }
        }
        .navigationTitle(L("Configurare", "Settings"))
        .onAppear { host = model.share.host; share = model.share.share; root = model.share.root; user = model.share.username; pass = model.password; dlna = model.dlnaLocation; label = model.deviceLabel }
    }
    func apply() async {
        model.share = .init(host: host.trimmingCharacters(in: .whitespaces), share: share.trimmingCharacters(in: .whitespaces), root: root, username: user, domain: "WORKGROUP")
        model.password = pass; model.dlnaLocation = dlna; model.deviceLabel = label
    }
}

func color(_ hex: String?) -> Color {
    guard let h = hex, h.count == 7, let v = Int(h.dropFirst(), radix: 16) else { return .gray }
    return Color(red: Double((v >> 16) & 255) / 255, green: Double((v >> 8) & 255) / 255, blue: Double(v & 255) / 255)
}

/// Profiles are listed by id, not by array position: the list is reloaded from the stick when the picker
/// appears, and an index from the old list could point past the end of the new one.
struct ProfileItem: Identifiable { let record: Record; var id: String { record["profileId"] as? String ?? UUID().uuidString } }
