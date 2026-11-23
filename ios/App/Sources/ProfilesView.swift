import SwiftUI
import HouseholdCore

/// "Cine se uită?" and "Adaugă profil", laid out like a streaming service's profile screens: square avatars, grey names,
/// a white ring while one is pressed, plain outlined buttons. Our own colours and brand; same screens as on the TV.
struct ProfilePickerView: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.horizontalSizeClass) var sizeClass
    @State var creating = false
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
                let l = Self.layout(width: g.size.width, count: model.profiles.count + 1, wide: wide)
                ScrollView {
                    VStack(spacing: 0) {
                        Text("Cine se uită?").font(.system(size: wide ? 46 : 30, weight: .medium)).foregroundStyle(.white)
                        LazyVGrid(columns: Array(repeating: GridItem(.fixed(l.tile), spacing: l.gap, alignment: .top), count: l.cols), spacing: wide ? 36 : 26) {
                            ForEach(model.profiles.map { ProfileItem(record: $0) }) { item in
                                let p = item.record
                                Button { Task { await model.select(p) } } label: {
                                    ProfileTile(emoji: avatarEmoji[p["avatar"] as? String ?? ""] ?? "🙂", tint: color(p["color"] as? String), name: p["name"] as? String ?? "", size: l.tile)
                                }
                                .buttonStyle(ProfileButtonStyle())
                            }
                            Button { creating = true } label: { AddProfileTile(size: l.tile) }
                                .buttonStyle(ProfileButtonStyle())
                                .disabled(!model.isConnected).opacity(model.isConnected ? 1 : 0.4)   // a new profile must go to the stick, so every device sees it
                        }
                        .padding(.top, wide ? 44 : 30)
                        connection.padding(.top, 24)
                        NavigationLink { DiagnosticsView() } label: { Text("Diagnostic") }
                            .buttonStyle(OutlineButtonStyle())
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
        .sheet(isPresented: $creating) { NewProfileView() }
        .task {
            if AppModel.isDemo { if AppModel.demoScreen == "addprofile" { creating = true }; return }
            await model.loadProfiles()
        }
    }

    @ViewBuilder var connection: some View {
        if !model.isConnected {
            if model.connecting {
                HStack(spacing: 10) { ProgressView(); Text("Se conectează la stick…") }.foregroundStyle(ProfileScreen.grey)
            } else {
                VStack(spacing: 12) {
                    Text("Profilurile sunt pe stick. Nu m-am putut conecta încă.").font(.footnote).foregroundStyle(ProfileScreen.grey).multilineTextAlignment(.center)
                    Button("Reîncearcă") { Task { await model.loadProfiles() } }.buttonStyle(OutlineButtonStyle())
                }
            }
        }
        if !model.status.isEmpty && !model.connecting {
            Text(model.status).font(.footnote).foregroundStyle(.orange).multilineTextAlignment(.center).padding(.top, 8)
        }
    }
}

enum ProfileScreen {
    static let bg = Color(white: 0.08)
    static let grey = Color(white: 0.55)
    /// Same order as the TV (core/src/profiles.js), so a new profile gets the same colour on every device.
    static let avatars = ["fox", "owl", "cat", "panda", "robot", "rocket", "star", "wave", "leaf", "moon"]
    static let colors = ["#e5484d", "#f76b15", "#ffc53d", "#46a758", "#12a594", "#3e63dd", "#8e4ec6", "#d6409f"]
}

/// A square avatar: the profile's colour with a soft light from the top left, the animal in the middle.
struct AvatarSquare: View {
    let emoji: String, tint: Color, size: CGFloat
    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: size * 0.07, style: .continuous).fill(tint)
            RoundedRectangle(cornerRadius: size * 0.07, style: .continuous)
                .fill(LinearGradient(stops: [.init(color: .white.opacity(0.22), location: 0), .init(color: .clear, location: 0.45), .init(color: .black.opacity(0.3), location: 1)],
                                     startPoint: .topLeading, endPoint: .bottomTrailing))
            Text(emoji).font(.system(size: size * 0.62))
        }
        .frame(width: size, height: size)
    }
}

struct ProfileTile: View {
    let emoji: String, tint: Color, name: String, size: CGFloat
    var body: some View {
        VStack(spacing: 10) {
            AvatarSquare(emoji: emoji, tint: tint, size: size)
            Text(name).font(.system(size: size > 130 ? 19 : 16)).lineLimit(1).frame(maxWidth: size)
        }
    }
}

struct AddProfileTile: View {
    let size: CGFloat
    var body: some View {
        VStack(spacing: 10) {
            Image(systemName: "plus.circle").font(.system(size: size * 0.5, weight: .light)).frame(width: size, height: size)
            Text("Profil nou").font(.system(size: size > 130 ? 19 : 16)).lineLimit(1)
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
    func makeBody(configuration: Configuration) -> some View {
        let lit = solid || configuration.isPressed
        return configuration.label
            .font(.system(size: 15, weight: solid ? .bold : .regular)).tracking(3).textCase(.uppercase)
            .foregroundStyle(solid ? ProfileScreen.bg : (lit ? Color.white : ProfileScreen.grey))
            .padding(.horizontal, 26).padding(.vertical, 12)
            .background(solid ? (configuration.isPressed ? Theme.accent : Color.white) : Color.clear)
            .overlay(Rectangle().stroke(solid ? Color.clear : (lit ? Color.white : ProfileScreen.grey), lineWidth: 1.5))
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

struct NewProfileView: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) var dismiss
    @State var name = ""
    @State var avatar = "fox"
    @State var colorHex: String? = nil
    @State var saving = false
    @State var error: String? = nil
    @FocusState var nameFocused: Bool
    var chosenColor: String { colorHex ?? ProfileScreen.colors[model.profiles.count % ProfileScreen.colors.count] }
    var trimmed: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                Text("Adaugă profil").font(.system(size: 32, weight: .medium)).foregroundStyle(.white)
                Text("Adaugă un profil pentru altcineva care se uită.").font(.subheadline).foregroundStyle(ProfileScreen.grey).padding(.top, 6)
                Rectangle().fill(Color(white: 0.2)).frame(height: 1).padding(.vertical, 22)
                HStack(alignment: .top, spacing: 18) {
                    AvatarSquare(emoji: avatarEmoji[avatar] ?? "🙂", tint: color(chosenColor), size: 96)
                        .animation(.easeOut(duration: 0.2), value: avatar)
                    TextField("", text: $name, prompt: Text("Nume").foregroundColor(Color(white: 0.8)))
                        .font(.title3).foregroundStyle(.white).padding(.horizontal, 14).padding(.vertical, 12)
                        .background(Color(white: 0.4))
                        .overlay(Rectangle().stroke(nameFocused ? Color.white : Color.clear, lineWidth: 2))
                        .focused($nameFocused).submitLabel(.done).textInputAutocapitalization(.words)
                }
                label("Avatar")
                LazyVGrid(columns: Array(repeating: GridItem(.fixed(52), spacing: 10), count: 5), alignment: .leading, spacing: 10) {   // two even rows of five
                    ForEach(ProfileScreen.avatars, id: \.self) { a in
                        Button { avatar = a } label: {
                            Text(avatarEmoji[a] ?? "🙂").font(.system(size: 30)).frame(width: 52, height: 52)
                                .background(Color(white: 0.15), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                                .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).stroke(a == avatar ? Color.white : Color.clear, lineWidth: 2.5))
                        }
                        .buttonStyle(CardButtonStyle())
                        .accessibilityLabel(a)
                    }
                }
                label("Culoare")
                HStack(spacing: 12) {
                    ForEach(ProfileScreen.colors, id: \.self) { c in
                        Button { colorHex = c } label: {
                            Circle().fill(color(c)).frame(width: 34, height: 34)
                                .overlay(Circle().stroke(c == chosenColor ? Color.white : Color.clear, lineWidth: 2.5).padding(-4))
                        }
                        .buttonStyle(CardButtonStyle())
                    }
                }
                Rectangle().fill(Color(white: 0.2)).frame(height: 1).padding(.vertical, 22)
                if let e = error { Text(e).font(.footnote).foregroundStyle(.orange).padding(.bottom, 12) }
                HStack(spacing: 14) {
                    Button(saving ? "Se salvează…" : "Creează") { Task { await create() } }
                        .buttonStyle(OutlineButtonStyle(solid: true)).disabled(trimmed.isEmpty || saving).opacity(trimmed.isEmpty ? 0.5 : 1)
                    Button("Renunță") { dismiss() }.buttonStyle(OutlineButtonStyle())
                }
            }
            .padding(24)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(ProfileScreen.bg.ignoresSafeArea())
        .presentationBackground(ProfileScreen.bg)
        .onAppear { if AppModel.isDemo { name = "Maria"; avatar = "moon"; colorHex = "#8e4ec6" } }
    }
    func label(_ t: String) -> some View {
        Text(t).font(.caption).tracking(2.5).textCase(.uppercase).foregroundStyle(ProfileScreen.grey).padding(.top, 22).padding(.bottom, 10)
    }
    func create() async {
        guard !trimmed.isEmpty, !saving else { return }
        saving = true; error = nil
        do { try await model.createProfile(name: trimmed, avatar: avatar, color: chosenColor); dismiss() }
        catch { self.error = "Nu s-a putut salva pe stick: \(Redact.redact(error.localizedDescription))"; saving = false }
    }
}
