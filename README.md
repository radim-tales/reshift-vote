# reshift-vote

Živé hlasovátko pro prezentaci "AI transformace" - ukázka rozdílu mezi
deterministickým a pravděpodobnostním přístupem. Publikum hlasuje z mobilu přes
QR, na plátně se živě plní graf.

- Bez databáze, bez npm závislostí (čisté Node stdlib). Stav drží v paměti.
- Telefon: `/`  ·  Plátno: `/present?key=TVUJ_KLIC`
- Deterministické otázky (matematika) = fialové sloupce + správná odpověď.
  Pravděpodobnostní (obloha) = coral sloupce, bez správné odpovědi.

## Lokální test

```
cd C:\workspace\reshift-vote
node server.js
```

- Plátno: http://localhost:3000/present?key=reshift2026
- Telefon (ze stejné WiFi): http://IP_POCITACE:3000/  (IP zjistíš `ipconfig`)

Otestuj ze dvou telefonů, ať víš, že sync jede.

## Ovládání plátna

- `→` / klikátko vpřed = další otázka
- `←` / klikátko vzad = předchozí
- `mezerník` = odhalit/skrýt rozložení + pointu (debrief)
- `R` = reset aktuální otázky
- Tlačítka dole dělají totéž + Reset vše

Po poslední otázce (6) přijde závěrečná syntézní obrazovka (Boeing / MCAS).

## Deploy na Coolify

1. Nahraj tenhle adresář do gitu (GitHub/GitLab), nebo použij Coolify "Dockerfile".
2. Nový resource → **Dockerfile** (v repu je připravený).
3. **Port** = `3000` (Coolify si přes Traefik nasadí doménu + TLS).
4. Nastav doménu, např. `hlasovani.digital-tales.cz`.
5. **Environment variables:**
   - `PRESENTER_KEY` = něco svého (NE `reshift2026`, ať ti do plátna nikdo nevleze)
   - `PORT` = `3000` (default, netřeba měnit)
6. Deploy. Plátno = `https://tvoje-domena/present?key=TVUJ_KLIC`.

QR na plátně vede automaticky na kořen domény (telefon), nemusíš nic ručně měnit.

## Úprava obsahu

Otázky, správné odpovědi a debrief hlášky jsou v `questions.js`. Klidně přepiš.
`OUTRO` na konci souboru je závěrečná syntézní obrazovka.

## Poznámky

- Stav je v paměti. Restart kontejneru = smazané hlasy (u jednorázovky to nevadí;
  před ostrým během klidně dej "Reset vše").
- Přehlasování je povolené (kdo klikne podruhé, přepíše svůj hlas).
- Fonty se tahají z Google Fonts; při výpadku naskočí systémový fallback.
