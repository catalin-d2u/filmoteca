# Filmoteca – ghid rapid (Windows, router TP-Link Archer AX73, LG webOS, iPhone/iPad)

Acest ghid te duce de la zero până la prima probă de continuare a vizionării între dispozitive.
Totul rămâne în rețeaua de acasă. Fișierele video și subtitrările de pe stick **nu sunt modificate niciodată**.
Aplicațiile scriu doar în folderul `HouseholdPlayer` de pe stick.

Etichete folosite mai jos:
- **[verificat]** – testat de mine pe calculator, cu simulatoare sau servere de test.
- **[așteaptă hardware]** – codul există, dar trebuie încercat pe televizoare, router, iPhone sau iPad.
- **[decizia ta]** – pas care costă bani sau publică ceva în afara casei. Nu îl fac fără acordul tău.

---

## 1. Routerul (o singură dată)

1. Deschide `http://tplinkwifi.net` în browser și intră în contul de administrator.
2. **Avansat → USB → Partajare USB** (denumirile pot varia ușor după firmware):
   - Activează **Network Neighborhood / Samba** (SMB). Opțional activează și **FTP (local)** ca rezervă.
   - Activează **Partajare securizată (Secure Sharing)**. Cu ea activă, contul *admin* al partajării poate citi și scrie, iar contul *vizitator* poate doar citi.
   - Notează numele volumului (de exemplu `sda1`) sau numele partajării (implicit `TP-SHARE`).
3. **Media Sharing / Server media (DLNA)** trebuie să rămână activ. Este deja activ dacă stick-ul apare în aplicația LG Media Player.
4. Aplicațiile au nevoie de contul cu drept de scriere (cel *admin* al partajării), dar scriu **doar** în `HouseholdPlayer\`. Serviciul de pe televizor refuză orice scriere, ștergere sau redenumire în afara acestui folder.

Parola nu ajunge niciodată în cod, în rapoarte sau în fișierele de pe stick. Pe iPhone/iPad se păstrează în Keychain. Pe televizor rămâne doar în memoria locală a aplicației.

## 2. Pregătirea laptopului Windows

Deschide **PowerShell** (nu ca administrator) și rulează:

```powershell
winget install OpenJS.NodeJS.LTS       # Node.js (LG recomandă 14.15.1 – 16.20.2 pentru CLI; vezi nota)
winget install Gyan.FFmpeg             # doar pentru clipurile de test
# închide și redeschide PowerShell, apoi:
npm install -g @webos-tools/cli        # CLI-ul oficial LG webOS
ares -V                                # trebuie să afișeze versiunea
```

Notă: pagina LG recomandă Node 14.15.1 – 16.20.2. Eu am construit `.ipk`-ul cu CLI 3.2.6 pe un Node mai nou fără probleme **[verificat]**. Dacă `ares` dă erori, instalează Node 16.20.2 (installer-ul de pe nodejs.org, secțiunea Previous Releases). Dacă ai avut vechiul „webOS TV SDK” sau „webOS OSE CLI”, dezinstalează-l întâi.

Dezarhivează proiectul (de exemplu în `C:\Filmoteca`) și rulează toate comenzile de mai jos din acel folder:

```powershell
cd C:\Filmoteca
```

## 3. Proba routerului (5 minute, nu modifică nimic)

```powershell
powershell -ExecutionPolicy Bypass -File .\tools\windows\Probe-Router.ps1 -Share '\\192.168.0.1\sda1'
```

Înlocuiește adresa și volumul cu ale tale. Scriptul:
- găsește serverul DLNA, caută un fișier video și verifică derularea (HTTP Range) la început și la sfârșit;
- calculează ID-ul media comun;
- face o probă de scriere **doar** în `HouseholdPlayer\` și raportează dialectul SMB;
- salvează pe Desktop fișierul **`household-probe-result.txt`**, cu adrese și nume de utilizator ascunse. Pe acesta mi-l trimiți.

Adaugă `-Ftp` dacă vrei să testezi și FTP-ul local. **[așteaptă hardware]** – scriptul PowerShell nu a putut fi rulat aici.

## 4. Clipuri de test (opțional, recomandat)

Scriptul pune clipurile sintetice într-un folder separat. Nu atinge filmele tale:

```powershell
powershell -ExecutionPolicy Bypass -File .\tools\windows\Make-TestClips.ps1 -Out '\\192.168.0.1\sda1\TestFilmoteca'
# doar clipurile pentru proba de continuare:
powershell -ExecutionPolicy Bypass -File .\tools\windows\Make-TestClips.ps1 -Out '\\192.168.0.1\sda1\TestFilmoteca' -Group acceptance
```

Vei obține, printre altele, `TestFilmoteca\Seriale\Proba\Season 1\Proba.S01E01.mkv` (3 minute, cu ceas afișat pe imagine), plus subtitrări în română (UTF-8 și Windows-1250), ASS și piste audio multiple. După copiere, routerul are nevoie de câteva minute ca să le indexeze în DLNA.

## 5. Televizoarele LG: Developer Mode

> **Cea mai simplă cale**, fără linie de comandă: `instalare-televizor-lg.md` (pas cu pas, cu webOS Dev Manager). Mai jos sunt aceiași pași cu instrumentele oficiale LG.
>
> **Două televizoare = două conturi LG Developer.** Cu același cont, Developer Mode rămâne activ pe un singur televizor (după ghidul comunitar webosbrew).

Faci asta o dată pe fiecare televizor (OLED65B33LA și 43QNED70A6A).

1. Creează un cont gratuit pe **developer.lge.com** (LG Developer).
2. Pe televizor: **LG Content Store / Apps** → caută **Developer Mode** → instalează → deschide → autentifică-te cu contul LG.
3. Activează **Dev Mode Status** → televizorul repornește. Deschide din nou aplicația și apasă **Key Server** (pornit).
4. Laptopul și televizorul trebuie să fie în aceeași rețea. În PowerShell:

```powershell
ares-setup-device
#   alege "add", nume: tv-oled, IP: adresa televizorului, port: 9922, utilizator ssh: prisoner (fără parolă)
ares-novacom --device tv-oled --getkey
#   la "input passphrase:" scrie codul de 6 caractere din colțul stânga-jos al aplicației Developer Mode (contează literele mari/mici)
ares-device --system-info --device tv-oled      # trebuie să afișeze modelul și versiunea webOS
```

Repetă cu numele `tv-qned` pentru al doilea televizor.

### Cât durează și cum se reînnoiește

- Sesiunea Developer Mode este **limitată în timp**. Timpul rămas se vede în câmpul **Remain Session** din aplicație. (Pagina LG nu precizează o durată fixă.)
- Ca să o prelungești, televizorul trebuie să fie conectat la internet. Deschide Developer Mode și apasă **EXTEND**. **Dacă timpul a expirat deja, nu mai poate fi prelungit.**
- Dacă televizorul repornește după expirare, Developer Mode se dezactivează și **aplicațiile instalate astfel sunt șterse**. La fel se întâmplă după 10 reporniri fără rețea.
- Progresul și profilurile **nu se pierd**, pentru că stau pe stick, în `HouseholdPlayer\`. Reinstalezi doar aplicația (pasul 6) și o configurezi din nou.
- Recomandare: pune-ți un memento la câteva săptămâni să apeși EXTEND pe ambele televizoare.

### Varianta oficială, fără expirare **[decizia ta]**

Calea LG este trimiterea aplicației prin **LG Seller Lounge** (seller.lgappstv.com). Urmează testele de calitate LG, iar după aprobare aplicația apare în **LG Apps** (magazinul de pe televizor). Înseamnă publicare externă, așa că nu fac nimic aici fără decizia ta explicită. Pentru uz în casă, Developer Mode este suficient.

## 6. Instalarea aplicației pe televizoare

`.ipk`-ul este deja construit: `com.household.player_0.3.17_all.ipk` **[verificat: împachetare]**. Îl poți instala direct:

```powershell
ares-install --device tv-oled .\com.household.player_0.3.17_all.ipk
ares-launch  --device tv-oled com.household.player
ares-install --device tv-qned .\com.household.player_0.3.17_all.ipk
```

Sau îl reconstruiești din sursă și îl instalezi într-un singur pas:

```powershell
powershell -ExecutionPolicy Bypass -File .\tools\windows\Build-WebOS.ps1 -Install -Device tv-oled
```

Aplicația apare ca **Filmoteca**. Odată instalată, merge **fără laptop** și **fără internet**.

### Prima configurare pe televizor

1. Ecranul **Configurare** se deschide singur. **Caută automat** găsește serverul DLNA al routerului. Dacă nu îl găsește, scrie URL-ul descrierii din raportul probei.
2. **Folder partajat**: protocol SMB, *Adresa routerului*, *Nume partajare / volum* (ex. `sda1`), utilizatorul și parola contului cu scriere. Completează și *Numele acestui televizor* (ex. „LG OLED sufragerie”).
3. **Testează accesul**, apoi **Salvează**. Televizorul scrie adresa DLNA în `HouseholdPlayer\config\dlna`, ca iPhone-ul și iPad-ul să o preia singure.
4. **Profil nou** → nume, față și culoare. Apoi **Rescanează** (sus în dreapta).

Telecomanda: săgețile mută selecția, **OK** alege, **Înapoi** revine. În player, ca la Netflix: orice săgeată aduce bara de progres; **stânga/dreapta** derulează (ținut apăsat, tot mai repede), **OK** pune pauză sau pornește, **jos** duce la butoane (subtitrări, audio, de la început, episodul următor), iar **⏪/⏩** sar 30 s.

## 7. iPhone și iPad (fără Mac)

**Varianta aleasă, gratuită:** build `.ipa` nesemnat pe GitHub, apoi semnare și instalare de pe Windows cu Sideloadly și Apple ID-ul tău gratuit (aplicația trebuie reînnoită la 7 zile). Pașii exacți sunt în [instalare-iphone-ipad.md](instalare-iphone-ipad.md). Tabelul de mai jos rămâne ca referință.

Codul aplicației iOS/iPadOS (una singură, universală) este gata. **Nu a fost compilat încă**, pentru că am nevoie de un Mac sau de un runner macOS **[așteaptă hardware/CI]**. Variantele, de la gratuit la plătit:

| Variantă | Cost | Ce obții | Limite |
|---|---|---|---|
| A. CI macOS, build pentru **simulator** | gratuit (GitHub Actions, în limita minutelor gratuite) | confirmarea că totul compilează și testele Swift trec | nu se instalează pe un iPhone real |
| B. **Cont Apple gratuit** + Sideloadly pe Windows | gratuit | instalare pe dispozitivele tale, fără Mac | aplicația expiră după **7 zile** (Sideloadly o poate reînnoi automat); max. 3 dispozitive și 3 aplicații pe dispozitiv; fără TestFlight |
| C. **Apple Developer Program** | taxă anuală **[decizia ta]** (de obicei 99 USD/an; o verific când decizi) | build semnat din CI, fără Mac | vezi mai jos |

**Varianta C, pas cu pas, doar de pe Windows** (doar după decizia ta):
1. Te înscrii în Apple Developer Program.
2. Generezi o cerere de certificat cu `openssl` pe Windows (îți dau comenzile exacte atunci), o încarci în portalul Apple și descarci certificatul.
3. Înregistrezi iPhone 17 Pro Max, iPhone 16 Plus și iPad, cu UDID-urile citite din aplicația **Apple Devices** pentru Windows (dispozitivul conectat prin cablu).
4. Creezi un profil de provizionare și adaugi certificatul și profilul ca *secrete* în GitHub. Nu ajung niciodată în cod.
5. Rulezi workflow-ul **iOS build** cu `mode: device`. Primești un `.ipa`. Instalarea pe dispozitive se face fie prin **TestFlight**, fie printr-o pagină de instalare OTA (cere găzduire HTTPS).
6. Cu **TestFlight**, fiecare build merge **90 de zile**. Până la 100 de testeri interni (trebuie să fie utilizatori în App Store Connect ai contului tău) sau până la 10.000 de testeri externi (primul build extern poate trece printr-o recenzie Apple). Așa funcționează și dacă membrii familiei au conturi Apple diferite. Încărcarea în TestFlight este dezactivată implicit în workflow (`upload_testflight: false`).

Pentru oricare variantă cu CI trebuie un depozit GitHub (workflow-ul **ios**, modurile `unsigned`, `simulator` sau `device`).

La prima pornire, iOS întreabă dacă aplicația poate accesa **rețeaua locală**. Apasă **Permite**, altfel nu vede routerul. Configurarea are aceleași câmpuri ca pe televizor. URL-ul DLNA poate rămâne gol, pentru că aplicația îl preia din `HouseholdPlayer\config\dlna`.

## 8. Ce se întâmplă dacă ceva nu merge

| Problemă | Efect | Ce fac |
|---|---|---|
| Televizorul nu poate scrie pe SMB (router doar SMB1 sau alt răspuns neobișnuit) | televizorul nu salvează progresul pe stick, deci iPhone-ul nu poate continua de unde ai rămas la TV | încerc FTP local (`ftp://tplinkwifi.net`, același cont, tot doar în `HouseholdPlayer`) |
| Nici SMB, nici FTP nu merg de pe televizor | redarea merge, dar continuarea TV → iPhone nu. iPhone → TV merge doar dacă televizorul poate măcar citi | **singura rezervă practică** ar fi o sincronizare opțională prin internet, doar pentru profiluri și marcaje. **Nu o adopt fără decizia ta.** Video-urile rămân oricum pe stick. |
| DLNA nu permite derularea (fără HTTP Range) | nu poți continua de la mijloc pe televizor | raportul probei arată asta. Atunci caut altă cale de redare pe televizor |
| Subtitrare încorporată invizibilă pe TV | webOS nu dă aplicațiilor pistele din MKV | de la 0.3.2 aplicația citește singură pistele text (SRT, ASS) din fișier; sunt marcate „încorporată”. Pistele PGS/VobSub (imagine) tot nu se pot afișa: folosește un `.srt` alăturat |

Fără internet: biblioteca, progresul și redarea merg normal. Lipsesc doar metadatele TMDB noi; cele deja descărcate rămân în cache (etapa următoare).

## 9. Ce îmi trimiți înapoi

Urmează **Fișa de test acasă** (`docs/ro/fisa-test-acasa.md`) și trimite-mi:
- `household-probe-result.txt` de pe Desktop;
- fișierele din `HouseholdPlayer\diagnostics\` de pe stick (rapoarte cu date sensibile ascunse, câte unul de la fiecare dispozitiv);
- fișa completată.
