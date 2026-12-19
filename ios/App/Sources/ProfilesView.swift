import SwiftUI
import HouseholdCore

/// "Cine se uită?" and "Adaugă profil", laid out like a streaming service's profile screens: square avatars, grey names,
/// a white ring while one is pressed, plain outlined buttons. Our own colours and brand; same screens as on the TV.
struct ProfilePickerView: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.horizontalSizeClass) var sizeClass
    @State var creating = false
    /// "Gestionează profilurile": a pencil on each face, a tap opens that profile's form.
    @State var managing = false
    @State var editing: ProfileItem? = nil
    var wide: Bool { sizeClass == .regular }

    /// Tile size and columns for the width at hand: two columns on the phone; on the iPad one row while the tiles stay
    /// at least 110 pt (portrait included), else fewer columns.
    static func layout(width: CGFloat, count: Int, wide: Bool) -> (tile: CGFloat, cols: Int, gap: CGFloat) {
        let gap: CGFloat = wide ? 32 : 28, usable = max(220, width - 48)
        guard wide else { return (min(124, (usable - gap) / 2), 2, gap) }
        var cols = max(1, min(5, count))
        while cols > 1 {
            let t = (usable - gap * CGFloat(cols - 1)) / CGFloat(cols)
            if t >= 110 { return (min(150, t), cols, gap) }
            cols -= 1
        }
        return (min(150, usable), 1, gap)
    }

    var body: some View {
        VStack(spacing: 0) {
            BrandMark().frame(maxWidth: .infinity, alignment: wide ? .leading : .center).padding(.horizontal, 28).padding(.top, 10).padding(.bottom, 6)
            GeometryReader { g in
                let l = Self.layout(width: g.size.width, count: model.profiles.count + (managing ? 0 : 1), wide: wide)
                ScrollView {
                    VStack(spacing: 0) {
                        Text(managing ? L("Gestionează profilurile", "Manage profiles") : L("Cine se uită?", "Who's watching?")).font(.system(size: wide ? 46 : 30, weight: .medium)).foregroundStyle(.white)
                        LazyVGrid(columns: Array(repeating: GridItem(.fixed(l.tile), spacing: l.gap, alignment: .top), count: l.cols), spacing: wide ? 36 : 26) {
                            ForEach(model.profiles.map { ProfileItem(record: $0) }) { item in
                                let p = item.record
                                Button { if managing { editing = item } else { Task { await model.select(p) } } } label: {
                                    ProfileTile(face: p["avatar"] as? String, tint: color(p["color"] as? String), name: p["name"] as? String ?? "", size: l.tile, editing: managing)
                                }
                                .buttonStyle(ProfileButtonStyle())
                                .accessibilityHint(Text(managing ? L("Editează profilul", "Edit profile") : ""))
                            }
                            if !managing {
                                Button { creating = true } label: { AddProfileTile(size: l.tile) }
                                    .buttonStyle(ProfileButtonStyle())
                                    .disabled(!model.isConnected || model.away).opacity(model.isConnected && !model.away ? 1 : 0.4)   // a new profile must go to the stick, so every device sees it
                            }
                        }
                        .padding(.top, wide ? 44 : 30)
                        .animation(.easeOut(duration: 0.2), value: managing)
                        if !managing, let n = model.expiryNotice { reminder(n).padding(.top, 26) }
                        connection.padding(.top, 24)
                        let actions = wide ? AnyLayout(HStackLayout(spacing: 14)) : AnyLayout(VStackLayout(spacing: 12))   // one under the other on the phone
                        actions {
                            if managing {
                                Button(L("Gata", "Done")) { managing = false }.buttonStyle(OutlineButtonStyle(solid: true))
                            } else {
                                if model.isConnected && !model.away && !model.profiles.isEmpty {
                                    Button(L("Gestionează profilurile", "Manage profiles")) { managing = true }.buttonStyle(OutlineButtonStyle())
                                }
                                NavigationLink { DiagnosticsView() } label: { Text(L("Diagnostic", "Diagnostics")) }
                                    .buttonStyle(OutlineButtonStyle())
                            }
                        }
                        .padding(.top, wide ? 40 : 28)
                    }
                    .padding(.vertical, 20)
                    .frame(width: g.size.width)
                    .frame(minHeight: g.size.height)   // centred while it fits, scrolls when it does not
                }
                .scrollBounceBehavior(.basedOnSize)
            }
        }
        .background(ProfileScreen.bg.ignoresSafeArea())
        .toolbar(.hidden, for: .navigationBar)
        .sheet(isPresented: $creating) { ProfileFormView() }
        .sheet(item: $editing) { item in ProfileFormView(editing: item.record) }
        .task {
            if AppModel.isDemo {
                if AppModel.demoScreen == "addprofile" { creating = true }
                if AppModel.demoScreen == "manage" || AppModel.demoScreen == "editprofile" { managing = true }
                if AppModel.demoScreen == "editprofile", let p = model.profiles.dropFirst().first { try? await Task.sleep(for: .seconds(1)); editing = ProfileItem(record: p) }
                return
            }
            await model.loadProfiles()
        }
    }

    /// The signature's expiry, on the profile screen too (it is the first thing seen after a start).
    func reminder(_ text: String) -> some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: "clock.badge.exclamationmark").foregroundStyle(Theme.accent)
            Text(text).font(.footnote).foregroundStyle(.white.opacity(0.9)).multilineTextAlignment(.leading)
        }
        .padding(14).frame(maxWidth: 460, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(Color(white: 0.14)))
        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).stroke(Theme.accent.opacity(0.5), lineWidth: 1))
        .padding(.horizontal, 24)
    }

    @ViewBuilder var connection: some View {
        if model.away {
            awayNote
        } else if !model.isConnected {
            if model.connecting {
                HStack(spacing: 10) { ProgressView(); Text(L("Se conectează la stick…", "Connecting to the stick…")) }.foregroundStyle(ProfileScreen.grey)
            } else {
                VStack(spacing: 12) {
                    Text(L("Profilurile sunt pe stick. Nu m-am putut conecta încă.", "The profiles are on the stick. I could not connect yet.")).font(.footnote).foregroundStyle(ProfileScreen.grey).multilineTextAlignment(.center)
                    Button(L("Reîncearcă", "Try again")) { Task { await model.loadProfiles() } }.buttonStyle(OutlineButtonStyle())
                }
            }
        }
        if !model.status.isEmpty && !model.connecting && !model.away {
            Text(model.status).font(.footnote).foregroundStyle(.orange).multilineTextAlignment(.center).padding(.top, 8)
        }
    }
}

extension ProfilePickerView {
    /// Away from home: the profiles kept on this device can be picked; the stick's videos wait for the home Wi-Fi.
    var awayNote: some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: "house.slash").foregroundStyle(Theme.accent)
            VStack(alignment: .leading, spacing: 6) {
                Text(model.awayText)
                if model.profiles.isEmpty { Text(model.noCachedProfilesText).foregroundStyle(.white.opacity(0.7)) }
                else { Text(L("Profilurile noi se adaugă doar acasă.", "New profiles can be added only at home.")).foregroundStyle(.white.opacity(0.7)) }
            }
            .font(.footnote).foregroundStyle(.white.opacity(0.9)).multilineTextAlignment(.leading)
        }
        .padding(14).frame(maxWidth: 460, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(Color(white: 0.14)))
        .padding(.horizontal, 24)
    }
}

enum ProfileScreen {
    static let bg = Color(white: 0.08)
    static let grey = Color(white: 0.55)
}

/// A square avatar: the profile's colour with a soft light from the top left, the drawn face on top (the same drawing
/// as on the TV, from tools/make-avatars.js). Old animal ids get their matching face. The pictures (2026-12-19) bring
/// their own dark blue background and fill the square; a small square (the corner of a page) shows only the head, as the
/// TV's menu does (its viewBox 17 3 66 66).
struct AvatarSquare: View {
    let face: String?, tint: Color, size: CGFloat
    var body: some View {
        let r = max(5, size * 0.07), id = Avatars.resolve(face)
        ZStack {
            if Avatars.isPic(id) {
                let head = size <= 40, k: CGFloat = head ? 100 / 66 : 1
                Image(Avatars.assetName(id)).resizable().interpolation(.high).scaledToFill()   // the winter one from 1 Dec to 15 Jan
                    .frame(width: size * k, height: size * k)
                    .offset(y: head ? size * k * 0.14 : 0)   // the head's middle (50, 36 of 100) to the square's middle
                    .frame(width: size, height: size).clipped()
            } else {
                RoundedRectangle(cornerRadius: r, style: .continuous).fill(tint)
                RoundedRectangle(cornerRadius: r, style: .continuous)
                    .fill(LinearGradient(stops: [.init(color: .white.opacity(0.22), location: 0), .init(color: .clear, location: 0.45), .init(color: .black.opacity(0.3), location: 1)],
                                         startPoint: .topLeading, endPoint: .bottomTrailing))
                Image("Avatar-" + id).resizable().interpolation(.high).scaledToFit()
            }
        }
        .frame(width: size, height: size)
        .clipShape(RoundedRectangle(cornerRadius: r, style: .continuous))
        .accessibilityHidden(true)
    }
}

struct ProfileTile: View {
    let face: String?, tint: Color, name: String, size: CGFloat
    var editing = false
    var body: some View {
        VStack(spacing: 10) {
            AvatarSquare(face: face, tint: tint, size: size)
                .overlay {
                    if editing {   // darkened, with a pencil in a ring, as on the TV
                        ZStack {
                            RoundedRectangle(cornerRadius: max(5, size * 0.07), style: .continuous).fill(.black.opacity(0.5))
                            Image(systemName: "pencil").font(.system(size: size * 0.2, weight: .semibold)).foregroundStyle(.white)
                                .frame(width: size * 0.38, height: size * 0.38).overlay(Circle().stroke(.white, lineWidth: 2))
                        }
                    }
                }
            Text(name).font(.system(size: size > 130 ? 19 : 16)).lineLimit(1).frame(maxWidth: size)
        }
    }
}

struct AddProfileTile: View {
    let size: CGFloat
    var body: some View {
        VStack(spacing: 10) {
            Image(systemName: "plus.circle").font(.system(size: size * 0.5, weight: .light)).frame(width: size, height: size)
            Text(L("Profil nou", "Add profile")).font(.system(size: size > 130 ? 19 : 16)).lineLimit(1)
        }
    }
}

/// Grey names that turn white and a white ring around the square while it is pressed (or under the iPad pointer).
struct ProfileButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .foregroundStyle(configuration.isPressed ? Color.white : ProfileScreen.grey)
            .overlay(alignment: .top) {
                GeometryReader { g in
                    RoundedRectangle(cornerRadius: g.size.width * 0.07 + 3, style: .continuous).stroke(Color.white, lineWidth: 3)
                        .frame(width: g.size.width + 6, height: g.size.width + 6).offset(x: -3, y: -3)
                        .opacity(configuration.isPressed ? 1 : 0)
                }
            }
            .scaleEffect(configuration.isPressed ? 0.96 : 1)
            .animation(.easeOut(duration: 0.15), value: configuration.isPressed)
            .contentShape(Rectangle())
            .hoverEffect(.lift)
    }
}

/// Square-cornered outlined button with spaced capitals; `solid` is the white main action.
struct OutlineButtonStyle: ButtonStyle {
    var solid = false
    /// Red outline and text: "Șterge profilul".
    var danger = false
    static let red = Color(red: 0.9, green: 0.28, blue: 0.3)
    func makeBody(configuration: Configuration) -> some View {
        let lit = solid || configuration.isPressed
        let line = danger ? Self.red.opacity(lit ? 1 : 0.8) : (lit ? Color.white : ProfileScreen.grey)
        return configuration.label
            .font(.system(size: 15, weight: solid ? .bold : .regular)).tracking(3).textCase(.uppercase)
            .foregroundStyle(solid ? ProfileScreen.bg : line)
            .padding(.horizontal, 26).padding(.vertical, 12)
            .background(solid ? (configuration.isPressed ? Theme.accent : Color.white) : Color.clear)
            .overlay(Rectangle().stroke(solid ? Color.clear : line, lineWidth: 1.5))
            .scaleEffect(configuration.isPressed ? 0.97 : 1)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}

/// The app icon (tools/icon.svg) drawn small, with the name next to it.
struct BrandMark: View {
    var body: some View {
        HStack(spacing: 10) {
            ZStack {
                RoundedRectangle(cornerRadius: 7, style: .continuous)
                    .fill(LinearGradient(colors: [Color(red: 1, green: 0.85, blue: 0.47), Color(red: 0.96, green: 0.66, blue: 0.23), Color(red: 0.88, green: 0.44, blue: 0.12)],
                                         startPoint: .topLeading, endPoint: .bottomTrailing))
                HouseShape().fill(Color(red: 0.063, green: 0.071, blue: 0.1))
                DoorShape().fill(Theme.accent)
            }
            .frame(width: 32, height: 32)
            Text("Filmoteca").font(.title3.weight(.heavy)).foregroundStyle(Theme.accent)
        }
        .accessibilityElement(children: .combine)
    }
}

/// The house of the app icon, from its 1024-unit drawing.
struct HouseShape: Shape {
    func path(in r: CGRect) -> Path {
        let s = min(r.width, r.height) / 1024
        func p(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: r.minX + x * s, y: r.minY + y * s) }
        var path = Path()
        path.move(to: p(512, 196)); path.addLine(to: p(842, 470)); path.addQuadCurve(to: p(836, 487), control: p(862, 487))
        path.addLine(to: p(790, 487)); path.addLine(to: p(790, 776)); path.addQuadCurve(to: p(738, 828), control: p(790, 828))
        path.addLine(to: p(286, 828)); path.addQuadCurve(to: p(234, 776), control: p(234, 828)); path.addLine(to: p(234, 487))
        path.addLine(to: p(188, 487)); path.addQuadCurve(to: p(182, 470), control: p(162, 487)); path.closeSubpath()
        return path
    }
}
/// The play-button door of the app icon.
struct DoorShape: Shape {
    func path(in r: CGRect) -> Path {
        let s = min(r.width, r.height) / 1024
        var path = Path()
        path.move(to: CGPoint(x: r.minX + 648 * s, y: r.minY + 640 * s))
        path.addLine(to: CGPoint(x: r.minX + 465 * s, y: r.minY + 534 * s)); path.addLine(to: CGPoint(x: r.minX + 465 * s, y: r.minY + 746 * s)); path.closeSubpath()
        return path
    }
}

/// "Adaugă profil", and with `editing` "Editează profilul": the same form, prefilled, with "Șterge profilul" under it.
struct ProfileFormView: View {
    var editing: Record? = nil
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) var dismiss
    @State var name = ""
    @State var face: String? = nil
    @State var colorHex: String? = nil
    @State var saving = false
    @State var error: String? = nil
    @State var confirmDelete = false
    @FocusState var nameFocused: Bool
    /// Until one is picked: the profile's own face and colour, or for a new one a face and a colour no profile has yet
    /// (Avatars.suggest, as on the TV).
    var others: [Record] { model.profiles.filter { $0["profileId"] as? String != editing?["profileId"] as? String } }
    var chosenFace: String { face ?? Avatars.suggest(others).avatar }
    var chosenColor: String { colorHex ?? Avatars.suggest(others).color }
    var trimmed: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }
    var profileName: String { editing?["name"] as? String ?? "" }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                Text(editing == nil ? L("Adaugă profil", "Add profile") : L("Editează profilul", "Edit profile")).font(.system(size: 32, weight: .medium)).foregroundStyle(.white)
                Text(editing == nil ? L("Adaugă un profil pentru altcineva care se uită.", "Add a profile for someone else who watches.") : L("Schimbă numele, fața sau culoarea. Istoricul rămâne la fel.", "Change the name, face or colour. The history stays the same."))
                    .font(.subheadline).foregroundStyle(ProfileScreen.grey).padding(.top, 6)
                Rectangle().fill(Color(white: 0.2)).frame(height: 1).padding(.vertical, 22)
                HStack(alignment: .top, spacing: 18) {
                    AvatarSquare(face: chosenFace, tint: color(chosenColor), size: 96)
                        .animation(.easeOut(duration: 0.2), value: chosenFace)
                    TextField("", text: $name, prompt: Text(L("Nume", "Name")).foregroundColor(Color(white: 0.8)))
                        .font(.title3).foregroundStyle(.white).padding(.horizontal, 14).padding(.vertical, 12)
                        .background(Color(white: 0.4))
                        .overlay(Rectangle().stroke(nameFocused ? Color.white : Color.clear, lineWidth: 2))
                        .focused($nameFocused).submitLabel(.done).textInputAutocapitalization(.words)
                }
                label("Avatar")
                LazyVGrid(columns: Array(repeating: GridItem(.fixed(46), spacing: 9), count: 6), alignment: .leading, spacing: 9) {   // four even rows of six: the pictures, then the drawn faces
                    ForEach(Avatars.ids, id: \.self) { a in
                        Button { face = a } label: {
                            AvatarSquare(face: a, tint: color(chosenColor), size: 46)
                                .overlay(RoundedRectangle(cornerRadius: 7, style: .continuous).stroke(a == chosenFace ? Color.white : Color.clear, lineWidth: 2.5).padding(-3))
                        }
                        .buttonStyle(CardButtonStyle())
                        .accessibilityLabel(AppLanguage.isEnglish ? a : Avatars.names[a] ?? a)
                        .accessibilityAddTraits(a == chosenFace ? .isSelected : [])
                    }
                }
                if !Avatars.isPic(chosenFace) {   // the pictures have their own background: the colour is for the drawn faces
                    label("Culoare")
                    HStack(spacing: 12) {
                        ForEach(Avatars.colors, id: \.self) { c in
                            Button { colorHex = c } label: {
                                Circle().fill(color(c)).frame(width: 34, height: 34)
                                    .overlay(Circle().stroke(c == chosenColor ? Color.white : Color.clear, lineWidth: 2.5).padding(-4))
                            }
                            .buttonStyle(CardButtonStyle())
                        }
                    }
                }
                Rectangle().fill(Color(white: 0.2)).frame(height: 1).padding(.vertical, 22)
                if let e = error { Text(e).font(.footnote).foregroundStyle(.orange).padding(.bottom, 12) }
                HStack(spacing: 14) {
                    Button(saving ? L("Se salvează…", "Saving…") : (editing == nil ? L("Creează", "Create") : L("Salvează", "Save"))) { Task { await save() } }
                        .buttonStyle(OutlineButtonStyle(solid: true)).disabled(trimmed.isEmpty || saving).opacity(trimmed.isEmpty ? 0.5 : 1)
                    Button(L("Renunță", "Cancel")) { dismiss() }.buttonStyle(OutlineButtonStyle())
                }
                if editing != nil {
                    Button { confirmDelete = true } label: { Label(L("Șterge profilul", "Delete profile"), systemImage: "trash") }
                        .buttonStyle(OutlineButtonStyle(danger: true)).disabled(saving).padding(.top, 26)
                }
            }
            .padding(24)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(ProfileScreen.bg.ignoresSafeArea())
        .presentationBackground(ProfileScreen.bg)
        .confirmationDialog(L("Ștergi profilul?", "Delete this profile?"), isPresented: $confirmDelete, titleVisibility: .visible) {
            Button(L("Șterge profilul", "Delete profile"), role: .destructive) { Task { await remove() } }
            Button(L("Păstrează", "Keep"), role: .cancel) {}
        } message: {
            Text(L("„\(profileName)” nu mai apare pe niciun dispozitiv. Ce a văzut rămâne salvat pe stick.", "“\(profileName)” will disappear from every device. What it watched stays saved on the stick."))
        }
        .onAppear {
            if let p = editing {
                name = p["name"] as? String ?? ""; face = Avatars.resolve(p["avatar"] as? String); colorHex = p["color"] as? String
                if let c = colorHex, !Avatars.colors.contains(c) { colorHex = nil }
            } else if AppModel.isDemo { name = "Maria"; face = "sleepy"; colorHex = "#8e4ec6" }
        }
    }
    func label(_ t: String) -> some View {
        Text(t).font(.caption).tracking(2.5).textCase(.uppercase).foregroundStyle(ProfileScreen.grey).padding(.top, 22).padding(.bottom, 10)
    }
    func save() async {
        guard !trimmed.isEmpty, !saving else { return }
        saving = true; error = nil
        do {
            if let id = editing?["profileId"] as? String {
                if AppModel.isDemo { dismiss(); return }
                try await model.updateProfile(id, ["name": trimmed, "avatar": chosenFace, "color": chosenColor])
            } else {
                try await model.createProfile(name: trimmed, avatar: chosenFace, color: chosenColor)
            }
            dismiss()
        }
        catch { self.error = L("Nu s-a putut salva pe stick: \(Redact.redact(error.localizedDescription))", "Could not save on the stick: \(Redact.redact(error.localizedDescription))"); saving = false }
    }
    func remove() async {
        guard let id = editing?["profileId"] as? String, !saving else { return }
        saving = true; error = nil
        do { try await model.deleteProfile(id); dismiss() }
        catch { self.error = L("Nu s-a putut șterge: \(Redact.redact(error.localizedDescription))", "Could not delete: \(Redact.redact(error.localizedDescription))"); saving = false }
    }
}
