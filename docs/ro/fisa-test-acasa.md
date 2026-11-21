# Fișa de test acasă – Filmoteca, etapa 1

Durată: cam 30–40 de minute. Ai nevoie de ambele televizoare, iPad, iPhone și clipurile de test (ghid, pasul 4).
Bifează fiecare rând cu ✅ (a mers), ❌ (nu a mers, notează ce ai văzut) sau ⏳ (nu s-a putut încerca).
La final trimite fișa, `household-probe-result.txt` și fișierele din `HouseholdPlayer\diagnostics\`.

Starea mea înainte de test: tot ce urmează este **[așteaptă hardware]**. Pe calculator, același scenariu a trecut în browser cu un server DLNA simulat: diferență la reluare 0,02 s, primul cadru în 260 ms **[verificat în simulare]**.

---

## A. Proba routerului (laptop)

| # | Pas | Rezultat |
|---|---|---|
| A1 | `Probe-Router.ps1` rulează până la „Done” | |
| A2 | În rezultat: `range` arată `206/206` (derularea funcționează) | |
| A3 | În rezultat: proba SMB `ok: true` și dialectul (notează-l: ____ ) | |

## B. Probă de scriere între dispozitive (verifică dacă fiecare vede ce scrie celălalt)

Pe toate dispozitivele: **Setări/Diagnostic** (pe TV: butonul **Diagnostic** din ecranul profilurilor; pe iOS: linkul **Diagnostic** de sub profiluri sau iconița stetoscop din ecranul principal).

| # | Pas | Rezultat |
|---|---|---|
| B1 | **LG OLED**: *Probă scriere: creează*. Notează **codul** afișat: ______ | |
| B2 | **iPad**: scrie codul la *Cod probă* → *2. Răspunde la cod* → apare „read + update OK” | |
| B3 | **LG OLED**: *Probă: verifică* → apare „update from „iPad…” visible, record cleaned up” | |
| B4 | Repetă B1–B3 cu **iPhone** în locul iPad-ului, apoi cu **LG QNED** în locul OLED-ului | |
| B5 | **LG OLED**: *Semantică redenumire* → notează textul afișat: __________ | |

## C. Scenariul de continuare (de făcut o dată cu LG OLED, apoi încă o dată cu LG QNED)

Folosește **Seriale → Proba → Sezonul 1 → Episodul 1** (clipul are un ceas mare pe imagine).
Profilul **A** este al tău. Creează și un profil **B** (de exemplu „Test”) pe oricare dispozitiv. Apare pe toate.

| # | Dispozitiv | Pas | Ce trebuie să vezi | Rezultat |
|---|---|---|---|---|
| C1 | iPad | Profil A → Proba E1 → **Redă**. Pauză când ceasul arată **00:01:42**. Ieși din player. | episodul apare la **Continuă vizionarea** | |
| C2 | LG | Profil A → Proba E1 → **Continuă** | pornește la **1:42** (±2 s) la primul cadru | |
| C3 | LG | Derulează înapoi la aproximativ **0:45** (de 6 ori stânga = −60 s, apoi dreapta dacă e nevoie). Redă până la **0:50**, apoi **OK** (pauză). Notează ora exactă afișată: ______ | — | |
| C4 | LG | Apasă **Înapoi** de două ori (ieși din player) | — | |
| C5 | iPhone | Profil A → Proba E1 → **Continuă** | pornește la ora din C3 (±2 s), **nu** la 1:42 | |
| C6 | iPhone | Schimbă profilul → **B** → Proba E1 | pornește de la **0:00**, fără „Continuă” | |
| C7 | LG | Închide aplicația complet (butonul Acasă, apoi închide-o din lista de aplicații) și redeschide-o → Profil A → Proba E1 | **Continuă** arată tot ora din C3 | |
| C8 | iPad | Redeschide aplicația (era oprită de la C1) → Profil A | arată ora din C3, **nu** 1:42 (tabletă veche care revine nu suprascrie) | |

Prima rulare (LG OLED): C2 ___ C3 ___ C5 ___ C6 ___ C7 ___ C8 ___
A doua rulare (LG QNED): C2 ___ C3 ___ C5 ___ C6 ___ C7 ___ C8 ___

## D. Verificări rapide pe fiecare televizor

| # | Pas | OLED | QNED |
|---|---|---|---|
| D1 | Diagnostic → *Test redare DLNA*: pornește un video și apare „Range 206/206” | | |
| D2 | Proba E1, meniu (sus/jos) → **Subtitrări** → „Română (UTF-8)” și „Română (Windows-1250)”: **ș ț ă î â** se văd corect | | |
| D3 | Același meniu → **Audio**: se poate alege a doua pistă | | |
| D4 | La sfârșitul E1 apare **Episodul următor** | | |
| D5 | Diagnostic → notează *Model / firmware / Serviciu JS Node*: | | |

## E. Raportul

Pe **fiecare** dispozitiv: **Diagnostic → Salvează raportul pe stick**. Rapoartele apar în `HouseholdPlayer\diagnostics\`. Nu conțin parole, iar adresele și utilizatorii sunt ascunși. Poți să le deschizi și să verifici înainte să mi le trimiți.

Dacă ceva nu merge, scrie la ❌ exact ce era pe ecran (sau fă o poză). Este destul ca să știu ce corectez.
