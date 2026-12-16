# VertX Insight — prototype 1

Van procesbeschrijving naar BPMN 2.0 met AI. Upload werkinstructies of procesbeschrijvingen. De AI maakt er eerst een
bewerkbare **Flow** van (rollen, genummerde stappen, beslispunten). Daaruit berekent de app automatisch een
**BPMN-diagram** met swimlanes, dat je in de editor verder aanpast en exporteert.

## Snel starten

Vereist: [Node.js](https://nodejs.org) 20 of nieuwer.

```bash
npm install
cp .env.example .env.local     # Windows: copy .env.example .env.local
npm run dev
```

Open http://localhost:3000.

Zonder API-sleutel draait de app in **testmodus** (`LLM_PROVIDER=mock`). Die maakt een simpel model van genummerde regels
of opsommingstekens, zoals `1. Klant: Aanvraag indienen`. Een regel met een `?` wordt een beslispunt. Voor echte analyses
stel je in `.env.local` een AI-aanbieder in:

| Aanbieder | Instellingen |
| --- | --- |
| Claude (Anthropic) | `LLM_PROVIDER=anthropic`, `ANTHROPIC_API_KEY=…` |
| OpenAI | `LLM_PROVIDER=openai`, `OPENAI_API_KEY=…` |
| Azure OpenAI (EU-regio) | `LLM_PROVIDER=azure`, `AZURE_OPENAI_ENDPOINT`, `AZURE_OPENAI_DEPLOYMENT`, `AZURE_OPENAI_API_KEY` |
| Mistral (EU) | `LLM_PROVIDER=mistral`, `MISTRAL_API_KEY=…` |

Met `LLM_MODEL` kies je een ander model dan de standaard. Herstart `npm run dev` na het wijzigen van `.env.local`.

## Wat zit erin

- **Projecten**: aanmaken, zoeken, sorteren, hernoemen, verwijderen.
- **Bronnen**: PDF (met tekstlaag), Word (.docx) en tekst uploaden met slepen of Importeren, of tekst plakken. Elke bron
  krijgt labels: tijdsdimensie (Huidig/Gewenst/Andere) en doel. Je kunt de uitgelezen tekst bekijken en het origineel downloaden.
- **Analyse-wizard**: maximaal 5 primaire bronnen, optionele contextbronnen, uitvoertaal en een extra instructie.
- **Analyse**
  - *Overzicht*: samenvatting, rollen en verantwoordelijkheden, en de uitkomst van de automatische controle.
  - *Bronnen*: de gebruikte bronnen (alleen-lezen).
  - *Flow*: actoren en stappen bewerken, inclusief beslispunten met takken. Daarna opslaan en het model opnieuw genereren.
  - *Model*: bpmn-js-editor met ongedaan maken/opnieuw, zoom, volledig scherm en automatisch opslaan. Exporteren naar
    `.bpmn`, `.svg` en `.png`.
  - *Verbeteringen*: knelpunten, uitzonderingen en open vragen, met broncitaat. Je markeert ze als relevant of irrelevant
    en kunt naar de bijbehorende stap springen.
- **Brontrouw**: de bron is leidend.
  - Elke stap krijgt een letterlijk citaat uit de bron. De app controleert zelf of dat citaat echt in de bron staat.
  - Wat de AI moest aannemen, zoals een rol die de bron niet noemt, staat als "Aanname" bij de stap.
  - In het Overzicht zie je de brondekking: hoeveel stappen letterlijk onderbouwd zijn.
  - Een tweede AI-ronde legt het model naast de bron en meldt wat ontbreekt, wat niet in de bron staat en wat afwijkt
    (zie Verbeteringen → Controle tegen de bron). Uitzetten met `LLM_VERIFY=false`.
  - Samenvatting downloaden als Markdown en de Flow als JSON.

## Hoe het werkt

```
bronnen ──► tekst uitlezen ──► AI (prompt) ──► Flow-JSON ──► normaliseren/repareren ──► layout ──► BPMN 2.0-XML ──► bpmn-js
                                                   ▲                                                            │
                                                   └──────────── gebruiker bewerkt Flow ◄──────────────────────┘
```

De AI schrijft bewust **geen** BPMN-XML of coördinaten, want daar maken taalmodellen veel fouten in. Het model levert
een eenvoudig JSON-tussenmodel. Dat wordt in code gecontroleerd en omgezet. De kern staat in `src/core` en heeft geen
afhankelijkheden:

| Bestand | Rol |
| --- | --- |
| `src/core/types.ts` | Het Flow-schema |
| `src/core/prompt.ts` | Systeemprompt en het uit een antwoord halen van JSON |
| `src/core/normalize.ts` | Validatie en reparatie: onbekende verwijzingen, ontbrekende start/einde, actoren, onbereikbare stappen |
| `src/core/layout.ts` | Automatische layout: lanes per actor, kolommen via langste pad, terugloops onder de lane |
| `src/core/bpmn.ts` | BPMN 2.0-XML inclusief diagram-informatie |
| `src/core/mock.ts` | Testgenerator zonder AI |
| `src/core/sourcecheck.ts` | Controle of citaten letterlijk in de bron staan; brondekking |
| `src/core/verify.ts` | Prompt voor de tweede ronde: model tegen de bron controleren |
| `src/core/diagram.ts` | Samenvoeg-gateways toevoegen voor het tekenen |

Overige mappen: `src/server` (opslag, tekstextractie, AI-aanbieders), `src/app/api` (REST-API) en
`src/app` + `src/components` (schermen).

Opslag gebeurt voorlopig in JSON-bestanden in `./data`. Die map staat in `.gitignore`.

## Testen

```bash
npm test                                          # unittests van de kern
npm run preview -- tests/fixtures/klachtafhandeling.json preview.svg   # layout bekijken zonder browser
```

## Bekende beperkingen en volgende stappen

- **Licentie bpmn-js**: het bpmn.io-watermerk moet zichtbaar blijven. Check de licentie voordat je commercieel gaat.
- **Nog niet ondersteund**: gescande PDF's en afbeeldingen (OCR), audio en video (transcriptie), .pptx, .xlsx en .vsdx.
- **Analyse**: draait synchroon in één verzoek. Voor grote documenten later een wachtrij met voortgang toevoegen.
- **Platform**: nog geen gebruikers, rechten, workspaces of versiegeschiedenis. Ook nog geen AI-chat/agent die de Flow aanpast.
- **Exportformaten**: Visio, PowerPoint, Word en PDF komen later.
- **Productie**: vervang de JSON-opslag door PostgreSQL en objectopslag in de EU. Voeg authenticatie toe (SSO) en zet
  de AI-aanroepen achter een EU-endpoint, zoals Azure EU, AWS Bedrock Frankfurt of Mistral.


## Procesbeheer (proceshuis en bibliotheek)

Naast **Modelleren** (projecten, bronnen, analyses) heeft de app een aparte omgeving **Procesbeheer**:

- **Proceshuis**: alle processen in lagen (1, 1.1, 1.1.1 …), ingedeeld in besturende, primaire en ondersteunende processen. Weergave als huis of als bewerkbare structuur (volgorde, niveau, hernoemen).
- **Procesplaat**: alleen-lezen weergave van het overgezette model. Klik op een stap om de rol, systemen en documenten te zien of te koppelen, of om door te klikken naar een subproces (↳).
- **Bibliotheek**: rollen, externe partijen, systemen, documenten en afdelingen, één keer vastgelegd en in alle processen hergebruikt. Per object zie je waar het gebruikt wordt; dubbele objecten kun je samenvoegen (de naam wordt dan een alias, zodat toekomstige modellen automatisch goed koppelen).
- **Overzetten**: in een analyse kies je *Naar procesbeheer*. Je kiest de plek in het proceshuis, koppelt de lanes aan rollen en laat eventueel de AI systemen en documenten per stap herkennen. Opnieuw overzetten maakt een nieuwe versie van hetzelfde proces. Modelleren blijft de werkplaats; procesbeheer is het vastgestelde overzicht.

Opslag: `data/procesbeheer/<workspace>/` (processen, versies, `library.json`, `relations.json`, `portal.json`, `history.jsonl` en `trash/`).

**Voorpagina's.** Per klantomgeving bouw je moderne voorpagina's waarmee medewerkers in één klik bij het juiste proces komen (Procesbeheer → Voorpagina → Bewerken):

- Blokken: kop (met logo), tegelrijen (kaart, groot pictogram of compact), waardeketen (pijlen met subprocessen), menu (links of als balk) en tekst.
- Tegels leiden naar een proces, een andere voorpagina, een deel van de bibliotheek of een website. "Subprocessen van het gekoppelde proces" blijft vanzelf actueel.
- Vertrekpunt: vanuit het proceshuis (direct een complete pagina) of met **Ontwerp met AI** (beschrijf wat je wilt; de AI kiest indeling, tegels en pictogrammen en koppelt alles aan het proceshuis). De AI kan ook een bestaande pagina aanpassen. Niets wordt bewaard voordat je op Opslaan klikt.
- **Huisstijl per klant**: logo, hoofd- en accentkleur, achtergrond, hoeken en lettertype. De rest van de app blijft in VertX-stijl.

**Relaties en RACI.** Elk proces en elke stap kan relaties hebben met objecten uit de bibliotheek: RACI (R/A/C/I), input, output, ondersteund door (systeem), risico, beheersmaatregel, KPI en gerelateerd. Risico's koppel je in de bibliotheek aan beheersmaatregelen ("beheerst door"). Per proces is er een **RACI-matrix** (de lane telt automatisch als R; controle op precies één A) en bij elke rol een **rolhandboek**: alle activiteiten in alle processen.

**Versiebeheer, review en publicatie.** Een proces is *concept*, *ter review* of *vastgesteld*. Bied het ter review aan (eventueel bij een vaste reviewer); de reviewer keurt goed (publiceert) of af (met reden). Eigenaren/beheerders kunnen direct vaststellen of een publicatie intrekken. **Lezers zien alleen de laatst gepubliceerde versie**; wijzigingen daarna blijven onzichtbaar tot de volgende publicatie. Per proces: eigenaar en herzieningsdatum (verlopen herzieningen staan bovenaan het proceshuis), plus een volledige **geschiedenis**. Verwijderen gaat naar de **prullenbak** (terugzetten herstelt ook koppelingen en relaties; definitief verwijderen alleen door eigenaar/beheerder).

**Beschrijvingen met opmaak.** Processen, stappen (toelichting/werkinstructie) en bibliotheekobjecten hebben een tekstverwerker: koppen, vet/cursief/onderstreept, lijsten, citaten, links, tabellen en afbeeldingen. Geplakte tekst uit Word of websites wordt gefilterd; op de server wordt alleen veilige opmaak bewaard.

**Analyses en proceshandboek** (Procesbeheer → Analyses): kwaliteitscontrole (verlopen herzieningen, ontbrekende eigenaar/A/plaat, niet-gepubliceerd, risico zonder maatregel, ongebruikte objecten, kapotte doorklikken), rollen × processen (RACI), systemen/documenten × processen, risico's met maatregelen, impactanalyse (object of proces) — alles ook naar Excel. Het **proceshandboek** (Word) bevat een inhoudsopgave en per proces de beschrijving, procesplaat, activiteiten, RACI en relaties; ook via de knop "Handboek (Word)" op elke procespagina. Lezers krijgen de gepubliceerde versies.

**Rollen.** Naast eigenaar, beheerder en lid is er de rol **lezer** (bijv. medewerkers van de klant): alleen voorpagina's, processen en bibliotheek bekijken; geen Modelleren en geen wijzigingen.


## Gebruikers en workspaces

- Bij de eerste start maak je via **/register** een account aan; je krijgt een eigen workspace.
  Projecten van vóór het inloggen worden automatisch aan de eerst aangemaakte workspace toegewezen.
- Rollen: **eigenaar** (alles), **beheerder** (leden en uitnodigingen), **lid** (projecten bewerken).
- Uitnodigen via **Instellingen → Uitnodigen**: bestaat het account al, dan wordt de persoon direct lid;
  anders krijg je een uitnodigingslink die je zelf doorstuurt (e-mail versturen zit nog niet in het prototype).
- Gegevens staan in `data/users.json`, `data/sessions.json` en `data/workspaces.json`. Wachtwoorden zijn met scrypt gehasht.
- Voor productie (bijv. overheid): vervangen door SSO via OIDC/SAML (bijv. Entra ID) en een database.

## AI-kosten beperken en volgen

- **Prompt caching (Anthropic):** de bronteksten staan als vast blok vooraan in de systeeminstructie. De broncontrole,
  een eventuele herhaalpoging en de chat lezen dat blok uit de cache (circa 10% van de invoerprijs; de cache blijft 5 minuten).
- **Verbruik:** elke AI-aanroep wordt gelogd in `data/usage.jsonl` (ook mislukte pogingen). Zichtbaar bij de analyse
  (Overzicht), bij elk chatantwoord, in de analyselijst van een project en onder **Instellingen → AI-verbruik**.
- Kosten zijn een schatting op basis van lijstprijzen; zie `.env.example` om prijzen in te stellen.

## Import en export

**Bronnen importeren**

| Formaat | Hoe |
| --- | --- |
| PDF met tekst, Word (.docx), tekst | direct uitgelezen |
| PowerPoint (.pptx) | tekst per dia plus sprekersnotities |
| Excel (.xlsx) | per werkblad de rijen als tabeltekst |
| Visio (.vsdx) | teksten in vormen plus verbindingen ("A → B") |
| BPMN 2.0 (.bpmn) | lanes, stappen en pijlen als tekst (bijv. een export uit ModelMatic of Signavio) |
| Gescande PDF, afbeeldingen (png/jpg/webp/gif) | uitgelezen door het AI-model (kost tokens; controleer de tekst) |
| Audio (mp3/m4a/wav/webm/ogg/mp4) en **Opnemen** in de browser | uitgeschreven via `TRANSCRIBE_API_KEY` (Anthropic kan geen audio); lange opnames worden in de browser in delen van 5 minuten gesplitst en als één bron samengevoegd |

Oude formaten (.doc, .ppt, .xls, .vsd) eerst opslaan als het nieuwe formaat.

**Exporteren** (gemaakt in de browser, zonder extra pakketten)

- Word (.docx): samenvatting, rollen, diagram (liggende pagina), stappen met bron en aannames, verbeteringen
- PowerPoint (.pptx): titel, diagram, rollen, stappen en verbeteringen, verdeeld over dia's
- Excel (.xlsx): werkbladen Stappen, Rollen en Bevindingen (met filters)
- BPMN 2.0, Markdown en Flow-JSON

- Visio (.vsdx): bewerkbare tekening met pools, lanes, vormen in BPMN-stijl en aan de vormen gekoppelde pijlen
  (gewone Visio-vormen, geen BPMN-stencil; gemaakt uit het actuele diagram, dus inclusief handmatige aanpassingen)

Alle exports staan onder **Exporteren** in de werkbalk van het model.

### Procesplaat in procesbeheer
- **Plaat bewerken**: beheerders en leden tekenen of wijzigen de plaat direct in procesbeheer. Opslaan maakt een nieuwe plaatversie; koppelingen (RACI, relaties, toelichtingen, subprocessen) blijven aan dezelfde stappen hangen. Koppelingen bij verwijderde stappen worden opgeruimd en vooraf gemeld. Een vastgesteld proces gaat na bewerken terug naar concept.
- **Controle tijdens tekenen**: ontbrekend begin/einde, doodlopende of onbereikbare stappen, beslispunten zonder vraag of labels en lege lanes worden rood/oranje gemarkeerd; klik om naar de stap te springen.
- **Lane koppelen aan rol** uit de bibliotheek tijdens het tekenen.
- **Pictogrammen** op stappen voor gekoppelde systemen, documenten, risico's en maatregelen; **⊞** opent een subproces.
- **Markeer rol**: toont alleen de stappen van één rol.
- **Afdrukken / PDF** met kop (code, naam, versie).
- **Vergelijken** (tabblad Versies): twee plaatversies naast elkaar, toegevoegd groen, gewijzigd oranje, verwijderd rood, plus gewijzigde relaties t.o.v. de publicatie.
- Overzetten vanuit Modelleren waarschuwt als de plaat in procesbeheer is bewerkt.

### Modellen naar het proceshuis slepen
In het proceshuis (weergave **Huis**) staat rechts het paneel **Uit Modelleren** met alle modellen uit je projecten. Sleep een model:
- op een band (Besturend, **Primair**, Ondersteunend) → nieuw hoofdproces in die band;
- op een proces of subproces → het model komt daaronder.
Na het loslaten opent het overzetvenster met die plek al ingevuld (rollen koppelen werkt zoals altijd). Zonder slepen kan het via **Plaatsen**. Het paneel toont of een model al in het proceshuis staat en of er in Modelleren een nieuwere versie is.
