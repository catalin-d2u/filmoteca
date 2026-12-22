import SwiftUI
import HouseholdCore

/// Dots in the cinemas' colours: Inspire Electroputere, Inspire Mercur, Cineplexx.
struct CineDots: View {
    let colors: [String]
    var size: CGFloat = 8
    var body: some View {
        HStack(spacing: 4) { ForEach(Array(colors.enumerated()), id: \.offset) { _, c in Circle().fill(color(c)).frame(width: size, height: size) } }
    }
}

/// The page a card of "Descoperă" opens: the hours for a film playing in Craiova, "Mai multe" for anything else.
struct FilmPage: View {
    let c: Sugg
    var via: String? = nil
    var body: some View { if c.cine?.soon == false { CinemaFilmView(c: c, via: via) } else { RecDetailView(c: c, via: via) } }
}

/// A film playing in Craiova: the trailer, the list and its hours by day, cinema and format (as SCREENS.cinema on the TV).
struct CinemaFilmView: View {
    let c: Sugg
    var via: String? = nil
    @EnvironmentObject var model: AppModel
    @EnvironmentObject var recs: RecsModel
    @Environment(\.horizontalSizeClass) var hsc
    @State private var day: String?
    @State private var p: CineProgramme?
    @State private var inList = false
    @State private var trailer: String?

    var body: some View {
        let regular = hsc == .regular
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                ZStack(alignment: .bottomLeading) {
                    ArtImage(url: c.backdrop ?? c.poster, share: false) { ArtPlaceholder(title: "", seed: c.id, showTitle: false) }
                        .frame(height: regular ? 440 : 330).frame(maxWidth: .infinity).clipped()
                    LinearGradient(stops: [.init(color: .clear, location: 0.35), .init(color: Theme.bg.opacity(0.85), location: 0.78), .init(color: Theme.bg, location: 1)], startPoint: .top, endPoint: .bottom)
                    VStack(alignment: .leading, spacing: 9) {
                        Text(c.name).font(.system(size: regular ? 38 : 28, weight: .heavy)).lineLimit(3).shadow(radius: 8)
                        if let m = c.meta.text { m.font(.footnote).foregroundStyle(.white.opacity(0.8)) }
                        buttons.padding(.top, 2)
                    }
                    .padding(.horizontal, 18)
                }
                VStack(alignment: .leading, spacing: 14) {
                    if let p { programme(p) } else { ProgressView().tint(.white).frame(maxWidth: .infinity).padding(.top, 20) }
                    NavigationLink { RecDetailView(c: c, via: via) } label: { Label(recs.t("cineAbout"), systemImage: "info.circle").frame(maxWidth: .infinity) }
                        .buttonStyle(SecondaryButtonStyle(fullWidth: true)).padding(.horizontal, 18)
                    if let u = p?.updated, !u.isEmpty { Text(u).font(.caption).foregroundStyle(.secondary).padding(.horizontal, 18) }
                }
                .frame(maxWidth: 900, alignment: .leading)
            }
            .padding(.bottom, 30)
        }
        .background(Theme.bg.ignoresSafeArea())
        .ignoresSafeArea(edges: .top)
        .toolbarBackground(.hidden, for: .navigationBar)
        .toolbarRole(.editor)
        .task(id: day) { if let x = await recs.programme(c.id, day: day), !Task.isCancelled { p = x } }
        .task {
            inList = await recs.inList(c.id, model); trailer = c.cine?.trailer
            if trailer == nil { trailer = (try? await recs.details(c, model))?.trailer }   // only the trailer is missing: TMDB's
        }
    }

    private var buttons: some View {
        HStack(spacing: 10) {
            if let k = trailer { Button { openTrailer(k) } label: { Label(recs.t("trailer"), systemImage: "play.fill") }.buttonStyle(PrimaryButtonStyle()) }
            if let k = c.stickKey, let t = model.library.titles[k] {
                NavigationLink { TitleDetailView(title: t) } label: { Label(recs.t("openOnStick"), systemImage: "play.fill") }.buttonStyle(SecondaryButtonStyle())
            } else {
                Button { Task { inList = await recs.toggleList(c, model, via: via) } } label: {
                    Label(inList ? recs.t("inList") : recs.t("addToList"), systemImage: inList ? "checkmark" : "plus")
                }.buttonStyle(SecondaryButtonStyle())
            }
        }
        .lineLimit(1).minimumScaleFactor(0.8)
    }

    @ViewBuilder private func programme(_ p: CineProgramme) -> some View {
        if let n = p.none { Text(n).font(.callout).foregroundStyle(.secondary).padding(.horizontal, 18) }
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(p.days, id: \.date) { d in
                    Button { day = d.date } label: {
                        Text(d.label).font(.subheadline.weight(.semibold)).foregroundStyle(p.day == d.date ? .black : .white)
                            .padding(.horizontal, 14).frame(height: 34).background(p.day == d.date ? Color.white : Color.white.opacity(0.12), in: Capsule())
                    }.buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 18)
        }
        ForEach(p.places) { x in
            VStack(alignment: .leading, spacing: 9) {
                Rectangle().fill(Theme.stroke).frame(height: 1)
                HStack(spacing: 8) { Circle().fill(color(x.color)).frame(width: 9, height: 9); Text(x.name).font(.headline) }.padding(.top, 2)
                ForEach(x.lines) { l in
                    HStack(alignment: .top, spacing: 10) {
                        Text(l.format).font(.caption.weight(.bold)).foregroundStyle(.secondary).frame(width: 64, alignment: .leading).padding(.top, 7)
                        LazyVGrid(columns: [GridItem(.adaptive(minimum: 58, maximum: 66), spacing: 8, alignment: .leading)], alignment: .leading, spacing: 8) {
                            ForEach(l.hours) { h in
                                Text(h.text).font(.subheadline.weight(.bold)).monospacedDigit().foregroundStyle(.white.opacity(h.past ? 0.32 : 1))
                                    .frame(maxWidth: .infinity).frame(height: 30).background(.white.opacity(h.past ? 0.05 : 0.16), in: RoundedRectangle(cornerRadius: 7))
                            }
                        }
                    }
                }
            }
            .padding(.horizontal, 18)
        }
    }
}
