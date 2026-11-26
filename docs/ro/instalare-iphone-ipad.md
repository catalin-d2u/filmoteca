# Instalare pe iPhone și iPad fără Mac și fără cost (Sideloadly + Apple ID gratuit)

Aplicația iOS se compilează gratuit pe GitHub, pe un calculator macOS din cloud. Rezultatul este un fișier
`Filmoteca-unsigned.ipa`. De pe laptopul cu Windows îl semnezi cu **Apple ID-ul tău obișnuit, gratuit**,
folosind **Sideloadly**, și îl instalezi prin cablu USB. Nu plătești nimic.

## Limitele contului gratuit (de știut dinainte)

- **Aplicația funcționează 7 zile.** După aceea nu mai pornește până nu o semnezi din nou. Reinstalarea peste ea durează un minut.
- **Progresul și profilurile nu se pierd** la expirare, pentru că stau pe stick, în `HouseholdPlayer\`. Dacă reinstalezi peste aplicația existentă, rămân și setările de pe telefon (inclusiv parola din Keychain).
- Maximum **3 aplicații instalate astfel** pe un dispozitiv și **10 ID-uri de aplicație la 7 zile** pe un Apple ID. Pentru Filmoteca pe 3 dispozitive ajunge.
- Sideloadly are un serviciu de fundal (*Sideloadly Daemon*) care reîmprospătează aplicația automat când se apropie expirarea. Condiția e ca laptopul să fie pornit și telefonul să fie văzut prin Wi-Fi (aceeași rețea, ecranul aprins) sau prin USB.
- Varianta fără limita de 7 zile este contul Apple Developer plătit (o semnătură ține până la un an). **Nu o folosim** decât dacă decizi tu altfel.

## 1. Descarcă aplicația compilată

1. Pe GitHub, în depozitul proiectului: **Actions → ios → Run workflow**, cu `mode: unsigned` (este valoarea implicită). Pot porni eu build-ul pentru tine.
2. După câteva minute (primul build a durat sub 2 minute), deschide rularea terminată și descarcă artefactul **Filmoteca-unsigned-ipa**. Este un `.zip` care conține `Filmoteca-unsigned.ipa`. Dezarhivează-l.

Cost: zero. Pentru un depozit privat, GitHub Free include lunar o sumă de calcul (12 USD, adică aproximativ 190 de minute macOS). Un build durează de obicei câteva minute. Fără card înregistrat, la epuizare build-urile se opresc până luna următoare. **Nu ți se taxează nimic.** Pentru un depozit public, build-urile macOS standard sunt gratuite fără limită.

## 2. Pregătește laptopul (o singură dată)

1. Dacă ai iTunes sau iCloud din **Microsoft Store**, dezinstalează-le.
2. Instalează **iTunes** și **iCloud** în versiunea „web”, de pe site-ul Apple (apple.com/itunes/download/win64 și pagina iCloud pentru Windows). Sideloadly cere explicit aceste versiuni.
3. Instalează **Sideloadly** de pe sideloadly.io.

Notă de siguranță: Sideloadly îți cere Apple ID-ul și parola ca să semneze aplicația. Dacă preferi, poți folosi un Apple ID secundar, creat doar pentru asta. Merge la fel.

## 3. Pregătește fiecare iPhone/iPad (o singură dată)

1. Conectează dispozitivul prin cablu la laptop, deblochează-l și apasă **Ai încredere în acest computer** (în engleză: **Trust**, apoi codul telefonului).
2. Pe dispozitiv: **Configurări → Confidențialitate și securitate → Mod dezvoltator** (în engleză: **Settings → Privacy & Security → Developer Mode**, jos de tot) → activează → dispozitivul repornește (**Restart**) → confirmă **Activează** (**Turn On**). Apple cere asta din iOS 16 pentru aplicațiile instalate în afara App Store.
   Dacă opțiunea nu apare, fă întâi pasul 4: iOS o afișează abia după prima instalare cu Sideloadly.

## 4. Instalează

1. Deschide Sideloadly. Dispozitivul apare sus. Trage `Filmoteca-unsigned.ipa` în fereastră.
2. Scrie Apple ID-ul la **Apple account** și apasă **Start**. La cerere, introdu parola și codul de verificare în doi pași.
3. Pe dispozitiv: **Configurări → General → VPN și gestionare dispozitiv** (**Settings → General → VPN & Device Management**) → atinge adresa ta de e-mail → **Ai încredere** (**Trust**).
4. Deschide **Filmoteca**. La întrebarea despre **rețeaua locală** (**Local Network**), apasă **Permite** (**Allow**). Fără ea, aplicația nu vede routerul.
5. Configurează folderul partajat (ghid, pasul 7). URL-ul DLNA poate rămâne gol, pentru că se preia de la televizor.

Repetă pașii 3–4 pentru iPhone 17 Pro Max, iPhone 16 Plus și iPad.

## 5. Reînnoirea la 7 zile

- **Automat:** în Sideloadly, activează reîmprospătarea automată (*auto-refresh*) și lasă *Sideloadly Daemon* pornit. Dacă vrei să meargă prin Wi-Fi, conectează o dată fiecare dispozitiv prin USB pentru împerechere. Telefonul trebuie să fie în aceeași rețea, cu ecranul aprins.
- **Manual:** repetă pasul 4, punctele 1–2, cu același `.ipa` și același Apple ID, înainte să treacă cele 7 zile. Dacă a expirat deja, procedezi la fel. Datele de pe stick rămân neatinse.
- **Aplicația te anunță** (de la 0.3.9): în ultima zi, pe **Cine se uită?** și sus pe ecranul principal apare „Aplicația expiră mâine la 14:20” (sau „azi”), cu ora exactă pentru dispozitivul respectiv. Data completă o vezi oricând în **Diagnostic**, la **Aplicație → Semnătura expiră**. Anunțul de pe ecranul principal se închide cu **X** și revine la următoarea pornire.

## Ecranul principal

- **Cine se uită?** arată profilurile ca pătrate mari; atingi unul ca să intri. **Profil nou** deschide **Adaugă profil**, unde alegi numele, fața și culoarea; ți se propune o față și o culoare pe care nu le are alt profil.
- **Gestionează profilurile**, sub fețe, pune un creion pe fiecare profil (de la 0.3.9). Atingi unul ca să-i schimbi numele, fața sau culoarea, apoi **Salvează**. Tot acolo e **Șterge profilul**, care te întreabă întâi. Un profil șters dispare de pe toate dispozitivele, dar ce a văzut rămâne pe stick. **Gata** te întoarce înapoi.
- Avatarele sunt aceleași fețe desenate ca pe televizor (de la 0.3.8); profilurile vechi primesc singure fața potrivită animalului lor. Sus în dreapta pe ecranul principal vezi fața și numele profilului ales; atingi acolo pentru **Schimbă profilul** și celelalte opțiuni.
- **Continuă vizionarea** arată un singur episod pentru fiecare serial: cel la care te-ai uitat ultima dată. Celelalte episoade începute le vezi pe pagina serialului, cu „oprit la” minutul la care ai rămas (de la 0.3.6).
- **Ține apăsat** pe un card din **Continuă vizionarea** pentru **Scoate din Continuă**, **Marchează ca văzut** și **Detalii** (de la 0.3.9). „Scoate din Continuă” doar îl ascunde din rând: locul la care ai rămas se păstrează, iar după ce te mai uiți puțin revine singur. Același buton e și pe pagina titlului.
- Pe pagina serialului, fiecare episod are în dreapta o **bifă rotundă**: o atingi și episodul e marcat ca văzut (se face verde), încă o atingere îl face nevăzut. La filme, butonul **Marchează ca văzut** e sub **De la început**.
- **Limba aplicației** (de la 0.3.12): din meniul profilului, sus în dreapta, alegi **Setări**, iar primul rând e **Limba aplicației**: **Română** (implicit) sau **English**. Ecranul se schimbă pe loc. Se schimbă doar pe telefonul sau tableta aceea, iar subtitrările rămân cum le-ai ales.
- Când ultima scanare de pe dispozitiv e mai veche de 6 ore, ecranul principal **caută singur episoade noi**; sus scrie „Caut episoade noi…” și, dacă găsește ceva, câte a găsit. **Rescanează biblioteca** din meniul profilului merge oricând.
- Pe imaginea mare și pe pagina titlului apar anii (la seriale, de la primul la ultimul an, sau „prezent” dacă încă rulează) și nota IMDb, de exemplu „2004–2012 • ★ 8,2 IMDb” (de la 0.3.7). Nota vine din fișierul public de note al IMDb, descărcat întreg o dată pe săptămână (cam 8 MB), așa că IMDb nu află ce titluri ai; notele se păstrează pe stick pentru toate dispozitivele.
- Pe pagina titlului, **De la început** ocupă tot rândul, iar **Corectează titlul** e creionul mic din dreapta sus (de la 0.3.7).

## În player

- Cât rulează introul, apare butonul alb **Sari peste intro** în dreapta-jos. Îl apeși dacă vrei, altfel introul merge mai departe. După ce l-ai apăsat, butonul dispare și nu mai sare încă o dată (de la 0.3.5); revine doar dacă te întorci tu în intro.
- La genericul de final apare cardul **Episodul următor** cu **Redă acum** și o numărătoare de 10 secunde. La zero pornește singur episodul următor, iar cel curent se marchează ca văzut. **X** închide cardul. După 3 episoade pornite singure fără să atingi ecranul, cardul așteaptă să apeși tu.
- Subtitrarea în română pornește singură când există, altfel cea în engleză. Ce alegi tu (inclusiv **Dezactivate**) se salvează pe stick pentru serialul respectiv, deci telefonul, tableta și televizoarele pornesc următorul episod cu aceeași subtitrare.
- Dacă te oprești sau ieși din aplicație înainte de ultimele 30 de secunde, episodul **nu** se marchează ca văzut și continuă de unde ai rămas, chiar dacă erai în genericul de final.
- În **Audio și subtitrări** reglezi **Mărimea** (A− / A+) și **Decalajul** subtitrării, în pași de 0,5 s (**+** = apare mai târziu). Fiecare dispozitiv își ține mărimea lui: la început e 80% pe telefon și 70% pe tabletă. La o mărime nouă imaginea se oprește cam o secundă și filmul continuă din același loc, cu aceeași subtitrare. Subtitrările cu stil (ASS, des la anime) își păstrează mărimea lor.
- **Sari peste intro** apare doar când aplicația știe singură unde e introul: din capitolele fișierului sau, la anime, din AniSkip. Butonul **Intro** pentru marcaje puse de mână a fost scos (de la 0.3.2).
- **Înapoi** răspunde imediat, chiar dacă stick-ul e lent sau nu răspunde (de la 0.3.4). Locul la care ai rămas se ține pe telefon și ajunge pe stick când acesta răspunde din nou.

## Dacă ceva nu merge

| Mesaj | Ce faci |
|---|---|
| Dispozitivul nu apare în Sideloadly | reinstalează iTunes și iCloud în versiunea web, repornește laptopul, deblochează telefonul |
| „maximum App ID limit” | ai atins 10 ID-uri în 7 zile; aștepți sau folosești alt Apple ID |
| „only have 3 sideloaded apps” | șterge o altă aplicație instalată prin Sideloadly |
| Aplicația nu pornește după o săptămână | semnătura a expirat; refaci pasul 4 |
| „Adresa routerului nu e bună” | în **Setări** scrie doar adresa, de exemplu `192.168.0.1`, fără `smb://` și fără `/sda1` |
| Aplicația nu vede routerul | **Configurări → Confidențialitate → Rețea locală → Filmoteca** pornit (**Settings → Privacy & Security → Local Network → Filmoteca**) |
