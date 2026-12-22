# „Cinema Craiova” in Descoperă (TV + iPhone/iPad)

**Why.** The user wants to see, in the app, what plays now and what is coming at Inspire Cinema and Cineplexx, with IMDb rating and trailer. City: Craiova.

**Approaches.** A: a category in Descoperă, on every device. B: an own „Cinema” item in the TV's menu. The user picked A on 2026-12-22, from mockups: the menu and the iPhone's five tabs stay as they are.

**What it does**
- First category after „Gen”, with a ticket. It replaces TMDB's „În cinema” (Romania-wide, no cinemas, no hours). „În curând” (TMDB) stays.
- Cover: which cinemas have the film, IMDb rating, the next hours; Program / Trailer / Adaugă în listă.
- „Acum în cinema” / „În curând” (by week, with the date), and a filter for one cinema.
- A film's page: hours by day, cinema and format; hours gone by are dimmed; when the programme was read.

**Sources** (public JSON behind the two sites; not documented, can change): `inspirecinema.ro/api` (cinemas 3 and 1), `app.cineplexx.ro/api` (cinema 1196). Names and pictures: TMDB. Ratings: IMDb's own file. Without a TMDB key the cinemas' names, posters and trailers are used.

**Rules**
- Asked only when the category is opened; never at start or while a video plays. Kept 3 hours (announcements 12). A site that fails twice is left alone for that asking, and the page says what is missing.
- Rules in `core/src/cinema.js`, data in `webos/app/js/cinema.js`, both shared with iOS through `ios/App/Resources/filmoteca-web.js`.

**Not included:** buying tickets, seats, other cities, notifications.
