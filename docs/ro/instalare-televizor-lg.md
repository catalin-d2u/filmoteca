# Filmoteca pe televizoarele LG – instalare pas cu pas (Windows)

Pentru **LG OLED65B33LA (webOS 23)** și **LG 43QNED70A6A (webOS 25)**. Același fișier merge pe ambele:
`com.household.player_0.3.18_all.ipk`.

Nu costă nimic. Folosești **Developer Mode**, modul gratuit al LG pentru aplicații instalate de tine.
Durează cam 15 minute pentru primul televizor și 5 minute pentru al doilea.

Numele din meniuri sunt în engleză. Dacă televizorul e în română, între paranteze e varianta în română.

---

## Ce îți trebuie

- Laptopul cu Windows, în **aceeași rețea** (același Wi-Fi sau cablu la același router) cu televizorul.
- Fișierul `com.household.player_0.3.18_all.ipk`, pe care ți l-am trimis.
- Un **cont LG Developer** gratuit.

> **Atenție, două televizoare:** cu un cont LG Developer poți fi conectat în Developer Mode pe **un singur televizor odată**. Dacă te conectezi cu același cont pe al doilea televizor, Developer Mode se oprește pe primul, iar aplicațiile instalate pe el se șterg. Așa scrie ghidul comunitar webosbrew; LG nu menționează asta. **Fă două conturi gratuite, cu două adrese de e-mail diferite**, câte unul pentru fiecare televizor.

---

## Pasul 1. Contul LG Developer (pe laptop, o dată pentru fiecare cont)

1. Deschide **https://webostv.developer.lge.com** și apasă **Sign In** (dreapta sus).
2. Apasă **CREATE ACCOUNT**. Alege țara (Romania) și apasă **CONFIRM**.
3. Bifează termenii și apasă **AGREE**.
4. Scrie e-mailul și o parolă, apoi **CONFIRM**.
5. Deschide e-mailul primit de la LG și apasă linkul de confirmare.

Pentru al doilea televizor repetă pașii cu alt e-mail.

---

## Pasul 2. Developer Mode pe televizor (o dată pe fiecare televizor)

1. Pe televizor deschide magazinul **LG Content Store** (pe unele modele apare ca **Apps**).
2. Caută **Developer Mode** și apasă **Install** (Instalare).
3. Deschide aplicația **Developer Mode** și autentifică-te cu e-mailul și parola contului LG Developer.
4. Pornește **Dev Mode Status**. Televizorul **repornește singur**.
5. După repornire, deschide din nou **Developer Mode** și pornește **Key Server**.
6. În colțul din **stânga-jos** al aplicației apare un cod de **6 caractere** (passphrase). Îl folosești la pasul 4. Contează literele mari și mici.

### Adresa IP a televizorului

Ai nevoie de ea la pasul 4. Pe televizor:
**Settings (Setări) → All Settings (Toate setările) → General → Network (Rețea) → Wi-Fi Connection** sau **Wired Connection** (conexiunea pe care o folosești) → **Advanced Wi-Fi Settings / Advanced settings (Setări avansate)**. Acolo scrie **IP Address**, de exemplu `192.168.0.105`.

O mai găsești și pe pagina routerului: **http://tplinkwifi.net** → **Network Map → Clients**.

---

## Pasul 3. webOS Dev Manager pe laptop (o singură dată)

**webOS Dev Manager** este un program gratuit, open source, care instalează aplicații pe un televizor în Developer Mode fără linie de comandă.

1. Deschide **https://github.com/webosbrew/dev-manager-desktop/releases**.
2. La cea mai nouă versiune (**Latest**), deschide **Assets** și descarcă fișierul care se termină în **`_x64_en-US.msi`**.
3. Rulează fișierul `.msi` și instalează. Dacă Windows afișează „Windows protected your PC”, apasă **More info → Run anyway**.

---

## Pasul 4. Adaugă televizorul în Dev Manager

1. Pe televizor, aplicația **Developer Mode** trebuie să fie deschisă, cu **Key Server** pornit.
2. În **webOS Dev Manager** alege adăugarea unui dispozitiv (**Add Device**).
3. Completează:
   - **Name:** `tv-oled` (sau `tv-qned` pentru al doilea televizor)
   - **Address / IP:** adresa IP a televizorului, de la pasul 2
   - **Port:** `9922` (lasă valoarea implicită)
   - Tipul conexiunii: **Developer Mode**
   - **Passphrase:** codul de 6 caractere din aplicația Developer Mode
4. Salvează. Televizorul apare în listă.

Am scris denumirile după descrierea programului. Etichetele exacte pot diferi puțin de la o versiune la alta.

---

## Pasul 5. Instalează Filmoteca

1. În Dev Manager, cu televizorul selectat, deschide secțiunea **Apps**.
2. Alege instalarea dintr-un fișier `.ipk` (butonul **Install**) și selectează `com.household.player_0.3.18_all.ipk`.
3. Așteaptă câteva secunde. **Filmoteca** apare în lista de aplicații a televizorului (butonul Home de pe telecomandă).

**Actualizare** (de exemplu de la 0.3.17 la 0.3.18): instalezi noul `.ipk` la fel, peste cel vechi. Progresul, profilurile și imaginile nu se pierd, pentru că stau pe stick. Setările televizorului (routerul și parola) ar trebui să rămână. Dacă totuși apare din nou ecranul **Configurare**, completează-l ca la pasul 6.

---

## Pasul 6. Prima configurare în Filmoteca

1. Se deschide singur ecranul **Configurare**. Apasă **Caută automat**, ca să găsească serverul media (DLNA) al routerului.
2. La **Folder partajat** alege **SMB** și completează:
   - Adresa routerului: `192.168.0.1`
   - Nume partajare / volum: `g`
   - Utilizatorul și parola contului de partajare din router
   - Numele acestui televizor, de exemplu „LG OLED sufragerie”
3. Apasă **Testează accesul**, apoi **Salvează**.
4. Alege profilul tău, sau creează unul cu **Profil nou**. Dacă biblioteca e goală, apasă **Rescanează**, sus în dreapta.

Posterele apar singure în câteva secunde. Dacă iPhone-ul a găsit deja imaginile, televizorul le ia de pe stick.

### Telecomanda

- **Săgețile** mută selecția, **OK** alege, **Înapoi** revine.
- La pornire, **Cine se uită?** arată profilurile ca pătrate mari; cel ales ultima dată e deja selectat. **Profil nou** deschide **Adaugă profil**, unde alegi numele, fața și culoarea. Ți se propune o față și o culoare pe care nu le are alt profil.
- Avatarele sunt fețe desenate pe culoarea profilului (de la 0.3.8). Profilurile mai vechi primesc singure fața potrivită animalului lor (vulpea devine Zâmbet, bufnița Ochelari, panda Ursuleț, racheta Ochelari de soare, steaua Steluțe, valul Râs, frunza Cu ochiul, luna Somnoros; pisica și robotul rămân), iar culoarea rămâne aceeași.
- **Gestionează profilurile**, sub fețe pe **Cine se uită?**, pune un creion pe fiecare profil (de la 0.3.9). **OK** pe unul deschide **Editează profilul**: schimbi numele, fața sau culoarea și apeși **Salvează**. Istoricul rămâne la fel. Tot acolo e **Șterge profilul**; televizorul întreabă întâi, cu **Păstrează** deja selectat, ca să nu ștergi din greșeală. Un profil șters dispare de pe toate dispozitivele, dar ce a văzut rămâne salvat pe stick. **Gata** te întoarce la **Cine se uită?**.
- **Continuă vizionarea** arată un singur episod pentru fiecare serial: cel la care te-ai uitat ultima dată. Celelalte episoade începute le vezi pe pagina serialului, fiecare cu minutul la care ai rămas (de la 0.3.6).
- **Scoate din Continuă**, pe pagina unui titlu aflat în **Continuă vizionarea**, îl scoate din rând (de la 0.3.9). Locul la care ai rămas se păstrează: **Continuă** de pe pagina titlului pornește tot de acolo, iar după ce te mai uiți puțin, titlul revine singur în rând.
- Pe pagina serialului, fiecare episod are în dreapta un **buton rotund** (de la 0.3.9). **OK** pe el îl marchează ca văzut (se face verde, cu bifă); încă un **OK** îl marchează ca nevăzut. Se salvează pe stick, deci se vede și pe telefon.
- Dacă apeși **Home** și deschizi din nou Filmoteca din lista de aplicații, revine unde erai (reparat în 0.3.10; înainte nu se mai deschidea). Pozele nu mai clipesc când pagina se actualizează.
- **Limba aplicației** (de la 0.3.12): pe **Cine se uită?** apeși **Setări** și sus alegi **Română** (implicit) sau **English**. Aplicația repornește imediat în limba aleasă. Se schimbă doar pe televizorul acela, iar subtitrările rămân cum le-ai ales.
- Când ultima scanare e mai veche de 6 ore, ecranul principal **caută singur episoade noi** (de la 0.3.9). Sus în dreapta scrie „Caut episoade noi…” cât durează, iar dacă găsește ceva îți spune câte. **Rescanează** merge în continuare oricând. Dacă routerul nu răspunde, mai încearcă după 30 de minute.
- Sus e un meniu: **Acasă · Seriale · Anime · Filme**, apoi **Rescanează** și, în dreapta, fața profilului cu numele lui lângă (numele de la 0.3.8), ca să vezi oricând cine se uită. Ajungi la el cu **sus** de pe imaginea mare sau cu **Înapoi** de pe orice rând. **OK** pe Seriale, Anime sau Filme te duce la rândul lor; profilul din dreapta te duce la **Cine se uită?**. **Diagnostic** e acum doar pe ecranul **Cine se uită?**.
- Imaginea mare e un panou sub meniu, iar primul rând (de obicei **Continuă vizionarea**) se vede dedesubt de cum intri. Pe imagine și pe pagina titlului apar anii (la seriale, de la primul la ultimul an, sau „prezent” dacă încă rulează) și nota IMDb, de exemplu „2004–2012 • ★ 8,2 IMDb” (de la 0.3.7). Nota vine din fișierul public de note al IMDb, descărcat întreg o dată pe săptămână (cam 8 MB), așa că IMDb nu află ce titluri ai; notele se păstrează pe stick pentru toate dispozitivele.
- **Corectează titlul** e acum un buton mic și discret, la capătul rândului de butoane de pe pagina titlului.
- În player, ca la Netflix: orice săgeată aduce bara de progres, deja selectată. **Stânga/dreapta** derulează: primele apăsări cu câte 10 s, iar dacă ții apăsat merge din ce în ce mai repede. Deasupra barei vezi unde ajungi și cât mai rămâne; filmul sare acolo când te oprești (sau imediat cu **OK**).
- **OK** pune pauză sau pornește redarea, iar butonul mare arată pauză (două linii) cât rulează și play cât e oprit. **⏪/⏩** derulează cu 30 s.
- **Jos** de pe bară duce la butoane: înapoi/înainte 10 s, play/pauză, **Audio și subtitrări**, **De la început** și **Episodul următor**.
- Cât sunt afișate butoanele, subtitrarea urcă deasupra lor ca să nu fie acoperită.
- **Cursorul telecomenzii (Magic Remote)** merge și el: ce e sub cursor se evidențiază și se deschide cu un clic, **rotița** derulează pagina, iar rândurile lungi au săgeți la capete. În player, când miști cursorul apar controalele; un clic pe imagine le arată sau le ascunde, iar un clic pe bară sare acolo. Orice tastă de pe telecomandă te întoarce la navigarea cu săgeți.
- **Subtitrările din interiorul fișierului MKV** (SRT, ASS) apar și ele: televizorul nu le dă aplicațiilor, așa că aplicația le citește singură din fișier, cam cu 5 minute înaintea imaginii. În listă sunt marcate „încorporată”. După o derulare mare, primele replici pot apărea cu o secundă-două întârziere. Pistele de tip imagine (PGS/VobSub) tot nu se pot afișa.
- Subtitrarea în română pornește singură când există, altfel cea în engleză (inclusiv pistele din fișierul MKV). Dacă alegi alta sau le oprești, alegerea se salvează pe stick pentru serialul respectiv, deci și telefonul, și tableta, și celălalt televizor o folosesc la următorul episod. Un „Dezactivate” ales înainte de 0.3.3, când televizorul nu putea arăta pistele din fișier, nu mai contează.
- Dacă te oprești înainte de ultimele 30 de secunde, episodul nu se marchează ca văzut și continuă de unde ai rămas.
- **Înapoi** imediat după ce pornește un episod te scoate din player dintr-o singură apăsare (de la 0.3.4). Bara care apare singură la pornire nu mai cere o apăsare în plus.
- Rândurile lungi și listele mari de episoade se încarcă pe bucăți, pe măsură ce te apropii de capăt. Cu sute de filme pe stick, săgețile merg la fel de lin ca cu câteva.
- În **Audio și subtitrări** reglezi **Mărimea** subtitrării (A− / A+) și **Decalajul**, în pași de 0,5 s. **+** înseamnă că subtitrarea apare mai târziu, **−** mai devreme. Fiecare televizor își ține mărimea lui (pornește de la 100%) pentru toate filmele; decalajul se ține minte pentru serialul respectiv.

### Sari peste intro și episodul următor

- Cât rulează introul, apare butonul alb **Sari peste intro** în dreapta-jos. Apeși **OK** dacă vrei să-l sari, sau nu apeși nimic și introul merge mai departe. După ce l-ai apăsat, butonul dispare și nu mai sare încă o dată (de la 0.3.5); revine doar dacă te întorci tu în intro.
- Când începe genericul de final (sau cu 20 de secunde înainte de final, dacă genericul nu e cunoscut), apare cardul **Episodul următor** cu **Redă acum** și o numărătoare de 10 secunde. La zero pornește singur episodul următor, iar cel curent se marchează ca văzut. **OK** îl pornește imediat, **Înapoi** închide cardul.
- După 3 episoade pornite singure fără să apeși nimic pe telecomandă, cardul nu mai numără și așteaptă să apeși **Redă acum**. Așa nu rulează serialul toată noaptea dacă ai adormit.

**De unde știe unde e introul:**

1. Din **capitolele fișierului**, dacă are capitole numite „Opening”, „Intro”, „Ending” etc. (des la anime).
2. Pentru anime, din **AniSkip**, o bază de date gratuită făcută de utilizatori. Televizorul întreabă o dată pentru toate episodele din bibliotecă, nu când pornești un episod, deci nu află ce te uiți.

Dacă nu știe din niciuna, butonul nu apare. Marcajele puse de mână au fost scoase (de la 0.3.2), pe televizoare și pe iPhone/iPad.

### Pentru tine și Lista mea (de la 0.3.13)

- În meniul de sus sunt acum și **Pentru tine** și **Lista mea**. Fiecare profil are recomandările și lista lui.
- **Pentru tine** recomandă doar titluri care **nu sunt pe stick**, pe baza a ce s-a văzut pe profilul acela: filme, seriale și anime. Rândurile sunt „Pentru că ai văzut …”, apoi filme, seriale și anime pe gustul tău. Nu recomandă niciodată ce ai văzut deja, nici după ce ai șters fișierele de pe stick.
- Imaginea mare de sus arată titlul pe care stai cu selecția și **de ce** e recomandat. Butoanele: **Adaugă în listă**, **Mai multe** (pagina titlului: descriere, regie, actori, sezoane, titluri asemănătoare) și **Nu mă interesează** (nu ți-l mai recomandă).
- **Lista mea** ține ce ți-a plăcut din recomandări, ca să le descarci mai târziu, cu numărul lor lângă nume în meniu. Când pui pe stick un titlu din listă, iese singur din ea și apare un mesaj „A apărut pe stick: …”.
- Nu se calculează nimic la pornirea aplicației și nimic cât rulează un film. Recomandările se pregătesc doar când deschizi **Pentru tine** (prima dată vezi „Caut recomandări pentru tine…” câteva secunde), apoi se țin minte pe stick și se refac singure după o zi sau după ce te mai uiți la ceva.
- Pentru filme și seriale e nevoie de cheia gratuită **TMDB** („API Key”, cea scurtă), pusă în fișierul `tmdb-key.txt` din folderul `HouseholdPlayer` de pe stick. Pentru anime nu trebuie nicio cheie (vin de la AniList). Pe internet pleacă doar numele titlurilor (ale celor văzute și ale celor recomandate), nu fișierele, progresul sau orele la care te uiți.

### Descoperă (de la 0.3.14)

- În meniu, între **Pentru tine** și **Lista mea**, e **Descoperă**: ce e nou sau popular pe platformele de streaming (din România, iar Netflix, Apple TV+ și Hulu din SUA), în cinema și ce urmează să apară. Nu ține cont de profil, e la fel pentru toată lumea.
- Sus sunt categoriile: **Nou pe streaming**, **Netflix**, **Prime Video**, **Disney+**, **Apple TV+**, **HBO Max**, **SkyShowtime**, **Crunchyroll** și **Hulu** (de la 0.3.16), **Seriale noi** (de la 0.3.15), **Populare**, **În cinema**, **În curând**, **Top** și **Perle ascunse**. Alegi una cu OK, sau stai o clipă cu selecția pe ea.
- **Apple TV+** și **Hulu** nu se vând în România, așa că TMDB nu are titluri pentru ele aici. Pentru ele se folosește catalogul din SUA (Apple TV+ de la 0.3.15, Hulu de la 0.3.16). În numele rândurilor, în imaginea mare și la **Unde îl vezi** scrie „(SUA)” după nume. **Crunchyroll** se vinde în România și folosește catalogul de aici.
- **Netflix** arată, de la 0.3.16, catalogul din SUA, la cererea familiei: pe cel din România îl știți deja din abonament. Rândurile scriu „Nou pe Netflix (SUA)”. La **Unde îl vezi** și la **În curând** scrie simplu „Netflix” când titlul e și pe Netflix în România, și „Netflix (SUA)” când e doar acolo. Catalogul din SUA e folosit și în **Nou pe streaming**, **Seriale noi** și **În curând**.
- **Gen** (de la 0.3.17) e primul buton din rândul de categorii. Cu OK se deschide lista de genuri: Acțiune și aventură, Animație, Comedie, Crimă, Documentar, Dramă, Familie, Mister, SF și fantasy, Război și politică, Western, Horror și Romantic (ultimele două doar la filme). Alegi unul cu OK, iar **Înapoi** închide lista fără schimbări.
- Genul ales rămâne și când schimbi categoria, până închizi aplicația sau schimbi profilul. Butonul arată „Gen: Mister ✕”, iar rândurile scriu „· Mister” după nume. Ca să vezi iar tot, alegi **Toate genurile** din listă (e primul, deci OK pe buton și încă un OK).
- Pentru un gen ales, TMDB e întrebat de listele acelui gen, cel mult câte ar fi fost și fără gen (la Horror și Romantic mai puține, doar filme). Ele se țin minte doar cât e deschisă aplicația, ca să nu ocupe loc pe televizor.
- Cu un gen ales, **Populare** arată ce e popular acum (TMDB nu are lista „săptămâna asta” pe genuri), **Top** pe cele mai bine notate din gen, iar **În cinema** și partea de cinema din **În curând** filmele din genul ales lansate de curând sau care urmează în cinematografele din România.
- **Seriale noi** are trei rânduri: seriale apărute în ultimele două luni pe platformele de mai sus (și cele lansate cu tot sezonul deodată), seriale mai vechi cu sezoane sau episoade noi, și alte seriale noi din ultimele două luni, care nu sunt pe platformele de mai sus.
- Pe fiecare copertă scrie platforma (sau „În cinema”) și, la ce urmează, data. Ce ai deja pe stick are semnul **✓ pe stick** și butonul **Deschide**. Restul le poți pune în **Lista mea** cu **Adaugă în listă**.
- **Mai multe** arată și **Unde îl vezi** în România: cu abonament, gratuit sau de cumpărat/închiriat (date de la JustWatch, prin TMDB).
- „Nou pe Netflix (SUA)” înseamnă titluri apărute recent care se găsesc acum pe Netflix în SUA (la fel Apple TV+ și Hulu; celelalte platforme, în România). TMDB nu spune ziua exactă în care un titlu a intrat pe o platformă.
- Se încarcă doar categoria pe care o deschizi și se ține minte 12 ore pe televizor. Nimic la pornire și nimic cât rulează un film. Pe internet pleacă doar categoria aleasă (și genul, dacă ai ales unul).
- Fără internet vezi ce s-a găsit ultima dată, cu un mesaj care spune asta. Dacă apare o problemă, apasă OK pe categorie ca să încerce din nou.
- Folosește aceeași cheie TMDB din `tmdb-key.txt`.
- În **Pentru tine**, **Lista mea** și **Descoperă**, titlurile și coperțile sunt în engleză, iar descrierile în română (când TMDB are traducerea; altfel în engleză). Titlurile puse în **Lista mea** înainte de 0.3.14 își primesc numele în engleză prima dată când deschizi **Lista mea**.
- **Banda de sus** (de la 0.3.18): pe primul rând, imaginea mare rămâne ca înainte. Când cobori pe al doilea rând sau mai jos, sub meniu apare o bandă subțire cu titlul pe care stai: posterul mic, numele, de unde e („Nou pe Netflix (SUA)”) și nota. Rândul pe care ești se oprește chiar sub bandă. Când urci iar pe primul rând, banda dispare și vezi imaginea mare.

### Trailer (de la 0.3.18)

- Butonul **Trailer** apare doar la titlurile care au un trailer pe YouTube:
  - în imaginea mare din **Descoperă**, **Pentru tine** și **Lista mea**, după **Mai multe**;
  - în **Mai multe**, după **Adaugă în listă** (sau după **Deschide**, la ce e pe stick);
  - pe pagina unui titlu de pe stick, după butoanele de redare. Aici apare după o secundă, pentru că trailerul se caută abia când deschizi pagina.
- La OK apare scurt „Se deschide trailerul în YouTube…”, apoi se deschide aplicația **YouTube** a televizorului, direct pe trailer. Dacă aplicația YouTube lipsește, se deschide în browserul televizorului.
- Când ai terminat, apasă **Înapoi** (sau butonul de aplicații) ca să revii în Filmoteca. **De verificat pe televizor:** dacă **Înapoi** din YouTube te întoarce direct în Filmoteca sau trece întâi prin ecranul de start YouTube.
- Trailerele vin de la TMDB și AniList, fără altă cheie. Pentru titlurile de pe stick pleacă pe internet doar numele titlului (sau codul lui IMDb), ca la postere. Trailerul în sine îl vede YouTube, ca orice alt video de acolo.

### Despre (de la 0.3.18)

- Textul mic de sub pagini (de unde vin imaginile, notificarea TMDB, notele IMDb) nu mai e pe **Acasă**, **Pentru tine**, **Descoperă** și **Lista mea**. E acum în **Setări** (pe **Cine se uită?** apeși **Setări**, ecranul **Configurare**), la final, în caseta **Despre**: versiunea aplicației, de unde vin informațiile și ce pleacă pe internet. Ajungi la ea cu săgeata jos de pe **Salvează**.
- În **Mai multe** a rămas doar rândul scurt „Unde îl vezi: date de la JustWatch, prin TMDB”, când pagina arată unde se vede titlul.

---

## Cât timp rămâne instalată

- Developer Mode are o **sesiune limitată**. Timpul rămas apare în aplicația Developer Mode, la **Remain Session**. LG nu spune o durată fixă; ghidul comunitar webosbrew vorbește de **1000 de ore** (cam 41 de zile).
- Ca să resetezi timpul, deschide **Developer Mode**, cu televizorul conectat la internet, și apasă **EXTEND**. **După ce timpul a expirat, nu se mai poate prelungi.**
- Dacă sesiunea expiră și televizorul repornește, **Filmoteca se șterge** de pe el. Progresul și profilurile rămân pe stick. Reinstalezi de la pasul 5. Dacă Developer Mode s-a oprit, refaci și pasul 2.
- **Amintirea din aplicație** (de la 0.3.9): la 30 de zile, **Cine se uită?** arată „Amintire: Developer Mode” cu ce ai de făcut. După ce apeși **EXTEND** în Developer Mode, apasă **Am apăsat EXTEND** și amintirea revine peste încă 30 de zile. **Mai târziu** o amână două zile. Fiecare televizor își ține socoteala lui.
- Dacă vrei și un memento în telefon, „EXTEND pe ambele televizoare” o dată pe lună ajunge.

---

## Dacă ceva nu merge

| Problemă | Ce faci |
|---|---|
| Dev Manager nu poate adăuga televizorul | Verifică trei lucruri: **Key Server** este pornit, laptopul e în aceeași rețea, codul e scris exact (litere mari și mici). |
| Tot nu merge, deși televizorul răspunde | Ghidul webosbrew recomandă: **Settings → General → User Agreements (Acorduri utilizator)**, debifezi opțiunile (televizorul repornește), apoi pornești din nou **Key Server**. |
| Adresa IP a televizorului s-a schimbat | În pagina routerului rezervă-i o adresă fixă (**Advanced → Network → DHCP Server → Address Reservation**), sau actualizează adresa în Dev Manager. |
| După o actualizare apare tot pictograma veche | Televizorul o ține minte până la o repornire adevărată: scoate-l din priză 30 de secunde. Dacă nici așa nu se schimbă, verifică în **Diagnostic** versiunea de la „Serviciu JS”; ca ultimă variantă, dezinstalează aplicația și instaleaz-o din nou (progresul și profilurile rămân pe stick, doar setările routerului le pui din nou). |
| Filmoteca a dispărut de pe televizor | Sesiunea Developer Mode a expirat. Refaci pasul 2 (dacă e nevoie) și pasul 5. |
| Posterele nu apar | Televizorul are nevoie de internet pentru primele imagini. După ce le-a găsit iPhone-ul, televizorul le ia și de pe stick. |
| Stick-ul sau routerul n-au răspuns cât te uitai | Poziția rămâne în televizor și ajunge pe stick singură când acesta răspunde din nou, chiar dacă ai mers mai departe între timp. Dacă între timp ai văzut același episod pe iPad, rămâne poziția mai nouă de pe iPad. |
| Folderul `HouseholdPlayer` de pe stick crește | De la 0.3.4, televizorul face curat singur de două ori pe zi: păstrează ultimele versiuni ale progresului și ale alegerilor de subtitrare și le șterge pe cele vechi. Nu atinge niciodată filmele și subtitrările tale. Curățenia așteaptă cât pornește un episod sau cât rulează o scanare. |
| Apare „Folderul partajat nu răspunde – progresul e păstrat local” și aplicația pare blocată | Era o eroare până la 0.3.1: după o pauză, conexiunea la stick se bloca și aplicația aștepta un minut. De la 0.3.2 conexiunea se reface singură în câteva secunde, iar progresul păstrat local se trimite pe stick automat. Dacă mesajul apare des și după 0.3.2, trimite-mi un raport din **Diagnostic**. |

### Varianta din linie de comandă (rezervă)

Dacă Dev Manager nu merge, ghidul rapid (`ghid-rapid.md`, secțiunile 2, 5 și 6) are aceiași pași cu instrumentele oficiale LG (`ares-setup-device`, `ares-install`).

---

*Surse: [LG – App Testing with Developer Mode App](https://webostv.developer.lge.com/develop/getting-started/developer-mode-app), [webOS Dev Manager](https://github.com/webosbrew/dev-manager-desktop), [webosbrew – Developer Mode](https://www.webosbrew.org/devmode/).*
