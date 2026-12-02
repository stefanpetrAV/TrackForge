# TrackForge

**TrackForge** is a local plugin for Disguise Designer. It imports CSV or Excel `.xlsx` track lists or REAPER regions, previews the changes, and creates tracks or updates the timecode (TC) tag on existing tracks. It can add one automatic cue per track, build Designer setlists (also from an Excel, CSV or PDF running order) and keeps an Excel spreadsheet of the whole project (tracks, TC tags, cues, notes, media versions, d3 network) up to date.

**Ready-to-install release:** [TrackForge-v0.5.0.zip](./release/TrackForge-v0.5.0.zip)

## GitHub release and source

The GitHub release ZIP contains the ready-to-install plugin folder. Extract it and copy the included `TrackForge` folder to the project's `plugins` folder. The GitHub repository also includes the plugin source under `packages/plugins/TrackForge`.

TrackForge source is a plugin package for `d3-plugin-toolkit`; build it from that toolkit workspace with `npm run build --workspace=trackforge`. The resulting files are written to the package's `dist` folder. Since v0.4.0 the package also depends on `exceljs`, used to write the styled project spreadsheet.

## Installation

1. Close Disguise Designer before installing or replacing plugin files.
2. Copy the contents of this distribution folder into the project's plugin folder, for example:

   ```text
   <project folder>\plugins\TrackForge\
   ```

3. Confirm that `d3plugin.json`, `index.html`, `icon.png`, `icon.svg`, and the `assets` folder are directly inside `TrackForge`.
4. Reopen the project in Designer and launch TrackForge from the plugin list.

Keep a backup of an existing plugin folder before replacing it, including the project spreadsheet (`<project name>_trackforge.xlsx`) that TrackForge saves there. The plugin folder location can vary by project setup; if TrackForge does not appear, check that the manifest is in the folder Designer scans for plugins.

## Usage

1. Prepare a `.csv` or `.xlsx` file and choose **Choose file** in TrackForge.
2. Confirm the automatically detected **Track name column** and **Timecode column**, or select the correct columns manually. Choose **No timecode — create tracks only** if the file has no TC column.
3. Review the report. Edit the proposed track name or timecode if needed.
4. Select individual rows, or use the checkbox in the table header to select all valid operations.
5. Choose **Apply changes** and review the result shown for each row.

Rows with invalid names or timecodes cannot be selected. Tracks whose TC tag already matches the imported value are marked as up to date and are not changed. In track-only mode, only new tracks can be selected; existing tracks are left unchanged.

## ReaperConnect

The **ReaperConnect** tab reads regions from a REAPER project, on this computer or another one on the network, and compares them with the tracks in Designer.

1. In REAPER, open **Preferences › Control/OSC/web**, add a **Web browser interface** and note its port (8080 by default). Set a username and password there if you want one. On the REAPER computer, allow incoming connections on that port in the firewall.
2. In TrackForge, enter the REAPER computer's IP address and port, the project frame rate and the project start TC, then choose **Test connection**.
3. Choose **Read regions**. Each region is matched to a track using the same name cleanup as file import, and its start time plus the project start TC gives the TC. Rows are marked as TC to update, missing in Designer, to repair, conflict (two regions with the same track name), in sync, or Designer only.
4. Edit a track name in the table if needed, select the rows and choose **Apply changes**. Designer-only tracks and conflicts are never changed.

TrackForge contacts REAPER through Designer, so the REAPER computer must be reachable from the Designer machine. The password is not saved.

## Auto cues

The **Auto cues** tab adds one CUE tag per track at 30 seconds, inside section 0, so the cue comes before the TC tag at the start of the second section.

1. Choose the numbering: start from **0**, **10** or **100** (with an optional increment, for example 10, 20, 30), or **X.Y.Z**, where X is the track position (1, 2, 3…) and Y and Z are fixed values.
2. Tracks are numbered in show order: tracks with a TC tag by TC, then tracks without TC by name. Any cue number can be edited in the table.
3. Every cue number must be unique. A number is flagged as a duplicate when another track already uses it, including CUE tags at other positions; `10`, `10.0` and `010` count as the same cue.
4. Select the rows and choose **Write cues**. Tracks that already have the same cue at 30 s are left unchanged, and tracks where 30 s is not in section 0 are skipped.

Cue numbers follow the disguise schema `X`, `X.Y` or `X.Y.Z`. Only the CUE tag at 30 s is written; sections and the TC tag are not changed.

## Setlist

The **Setlist** tab builds the show running order and writes it to Designer as a setlist.

1. Choose an existing setlist, or **+ New setlist** and a name. Choose the transport the setlist should be assigned to.
2. Set the order: drag the rows or use the arrows, add tracks from **Other tracks** (**Add all** adds them in TC order), or read it from a document.
3. **Order from a document** reads an Excel `.xlsx`, CSV or PDF running order. Timecodes are not needed: each line is matched to a track by its name, ignoring numbering (`1.`, `#02 -`) and durations (`3:45`). Small spelling differences are accepted and marked *Similar name*. Lines that name no track (titles, notes, new songs) are listed apart, and a track can be picked for any of them by hand. **Use this order** puts the result in the running order.
4. **Write setlist to Designer** creates or updates the setlist and assigns it to the transport. Designer's API can only add tracks at the end of a setlist: when tracks are only added, TrackForge appends them; when the order changes or a track is removed, it builds the setlist again under the same name, points the transports at the new one and moves the old one to the Designer trash.
5. **Playback** sends commands to the chosen transport through Designer's API: go to a track (⇥ in the table), play, play section, stop, start of track, previous and next track. The track on the transport is highlighted. Previous and next follow the setlist assigned to the transport in Designer.

A scanned PDF has no text to read; export the running order from its original program instead. Automatic setlists are shown but cannot be edited.

## Project spreadsheet

TrackForge can keep an Excel file describing the whole Designer project, whatever the source of the tracks (file import, ReaperConnect, automatic cues, or tracks made by hand in Designer). The bar under the tabs controls it.

1. The sheet is saved in the TrackForge plugin folder of the project (`<project folder>\plugins\TrackForge`). If that folder is not found, it is saved in the project folder. **Copy the sheet somewhere else before replacing the plugin folder with a new version**, otherwise it is deleted with the old plugin files.
2. **Update / create sheet** writes it immediately. The file is named `<project name>_trackforge.xlsx` and is created if it does not exist.
3. **Auto-update** is on by default: the sheet is created when the plugin opens and rewritten after every change TrackForge makes in Designer (file import, ReaperConnect, automatic cues), so it exists whatever the import source. A rewrite only happens when the data changed. Turn it off to update only with the button.

The file is formatted for reading and printing, with the TrackForge logo, the project name and a header on every worksheet:

| Worksheet | Content |
| --- | --- |
| `Overview` | Project name and folder, last update, Designer version, and a summary: tracks, TC tags, cues, notes, media, media with a newer version, machines, setlists. |
| `Tracks` | One row per track: name, all TC tags, cues, notes (several values separated by ` \| `), number of media, sections, length, Designer path. |
| `Media` | One row per media key on a track layer: track, layer, layer type, media file, **version in timeline**, version status, key time, layer start and end, disabled layers, Designer path. |
| `Events` | One row per TC tag, cue, note or other tag: track, section, time from the start of the track, type, value. |
| `Setlists` | One row per track of each setlist, in running order: setlist, position, track, TC tags, cues, length, transports using the setlist. |
| `Session` | The machines in the d3 network (name, hostname, IP, role, type, software version, status) and other session properties Designer reports. |

The version in timeline is the version Designer reports for the media, or the `v###` number in the file name (for example `intro_v003.mov`). When the project holds a higher version of the same file, the version status says *Newer version v### available*.

Changes to the Session worksheet alone (for example a machine going offline) do not trigger an automatic rewrite; they are written with the next change or with **Update / create sheet**.

**Manual edits.** TrackForge remembers what it last wrote. If the file was changed by hand since then, it does not overwrite it: it lists the changed cells and asks whether to **Overwrite** with the current Designer data or **Keep my edits** (automatic updates then pause until you update the sheet again). A file with the same name that TrackForge did not write is treated the same way. Close the file in Excel before an update, because Windows locks open files.

## Input file format

TrackForge looks for a header row within the first 20 rows. It supports comma-, semicolon-, and tab-delimited CSV files. For Excel, it uses the first worksheet containing a usable header row.

Common English and Italian headings are detected automatically (case, spaces, and line breaks do not matter):

| Data | Example headings |
| --- | --- |
| Track name | `Name`, `Song`, `Song Name`, `Track`, `Track Name`, `Segment`, `Title & Dur`, `Cue`, `Traccia`, `Nome traccia`, `Canzone`, `Nome canzone`, `Titolo`, `Titolo brano`, `Nome brano` |
| Timecode | `TC`, `TC Start`, `Start`, `Start Time`, `Timecode`, `Timecode Start`, `LTC`, `Ora inizio`, `Timecode inizio` |

If a heading is missing or uses a different name, the file's columns are still shown and can be mapped manually. For CSV files without a header that consist of numbered rows (number in the first column and name in the second), TrackForge keeps the first row as data and suggests the second column for track names.

Timecodes may use `H:MM:SS:FF`, `HH:MM:SS:FF`, `H:MM:SS`, or `HH:MM:SS`. If frames are omitted, TrackForge uses `00`.

```text
01:23:45:12
01:23:45       -> 01:23:45:00
1:23:45:12
```

For multi-row Excel headings, TrackForge prefers the more specific data-table headings (for example, `TITLE & DUR` and `TC START`) over an earlier general heading. The track name is derived from the selected name value. TrackForge removes the file extension, trailing duration lines such as `dur 4'31''`, and recognized technical suffixes such as `_REF MIX`, `_L_MIX`, `_OPEN##_MUSIC`, and trailing `[chan ...]` data.

## Track behavior

- A new track is created with an empty first section lasting one minute; the TC tag is placed in the second section.
- In track-only mode, a new track is created with the same section layout but no TC tag. Existing tracks are not modified.
- An existing track is not recreated. Its TC tag is updated only if the imported value differs.
- If an existing track is missing the minimum section structure, TrackForge attempts to repair it before writing the tag.
- TrackForge checks the resulting section and tag state and reports an error if Designer does not confirm the operation.

Test on a copy of the project before applying a large or important track list.

## Troubleshooting

- **Designer not connected:** Open TrackForge from the running Designer project and confirm that the project is loaded.
- **TrackForge is not listed:** Check the plugin folder location, `d3plugin.json`, and the `assets` folder. Restart or refresh Designer's plugin list after installing.
- **The Launcher shows a generic icon:** Check that `icon.svg` is next to `d3plugin.json`, then restart or refresh the Launcher.
- **No preview appears:** Choose a track name column and either a timecode column or **No timecode — create tracks only**. Ensure the file includes a header row and data rows.
- **Invalid timecode:** Use `H:MM:SS`, `HH:MM:SS`, `H:MM:SS:FF`, or `HH:MM:SS:FF`; minutes and seconds must be between `00` and `59`.
- **An operation fails:** Read the row's status message and verify that the project is writable and Designer remains connected.
- **REAPER not reachable:** Check that REAPER is open, that its web interface uses the port entered in TrackForge, and that the firewall on the REAPER computer allows incoming connections from the Designer machine. The detail in brackets after the message shows the network error.
- **Region TCs are offset:** Check the frame rate and the project start TC in ReaperConnect; they must match the REAPER project settings.
- **The spreadsheet is not written:** Read the message in the spreadsheet bar; it includes Designer's own error. Close the file in Excel, which locks it, and check that the plugin folder is writable.
- **Media or Session worksheet is empty:** Designer did not expose that information through its Python API on this version; send the message or a screenshot to the developer.

---

Created by Stefano Petroni

---

# TrackForge (Italiano)

**TrackForge** è un plugin locale per Disguise Designer. Importa scalette CSV o Excel `.xlsx` o le region di REAPER, mostra un'anteprima delle modifiche e crea le track oppure aggiorna il tag timecode (TC) delle track esistenti. Può aggiungere una cue automatica per track, creare le setlist di Designer (anche da una scaletta Excel, CSV o PDF) e tiene aggiornato un foglio Excel con tutto il progetto (track, tag TC, cue, note, versioni dei media, rete d3).

**Release pronta per l'installazione:** [TrackForge-v0.5.0.zip](./release/TrackForge-v0.5.0.zip)

## Release GitHub e sorgenti

Lo ZIP della release GitHub contiene la cartella plugin pronta per l'installazione. Estrailo e copia la cartella `TrackForge` inclusa nella cartella `plugins` del progetto. Il repository GitHub include anche il codice sorgente del plugin in `packages/plugins/TrackForge`.

Il sorgente TrackForge è un pacchetto per `d3-plugin-toolkit`; per compilarlo, usa il workspace del toolkit con `npm run build --workspace=trackforge`. I file risultanti vengono scritti nella cartella `dist` del pacchetto. Dalla v0.4.0 il pacchetto usa anche `exceljs`, per scrivere il foglio di progetto formattato.

## Installazione

1. Chiudi Disguise Designer prima di installare o sostituire i file del plugin.
2. Copia il contenuto di questa cartella di distribuzione nella cartella plugin del progetto, ad esempio:

   ```text
   <cartella progetto>\plugins\TrackForge\
   ```

3. Verifica che `d3plugin.json`, `index.html`, `icon.png`, `icon.svg` e la cartella `assets` si trovino direttamente dentro `TrackForge`.
4. Riapri il progetto in Designer e avvia TrackForge dall'elenco dei plugin.

Prima di sostituire un plugin già installato, conserva una copia di backup della cartella, compreso il foglio di progetto (`<nome progetto>_trackforge.xlsx`) che TrackForge salva lì dentro. Il percorso dei plugin può variare in base alla configurazione del progetto; se TrackForge non compare, verifica che il manifest si trovi nella cartella esaminata da Designer.

## Utilizzo

1. Prepara un file `.csv` o `.xlsx` e seleziona **Choose file** in TrackForge.
2. Verifica le colonne rilevate automaticamente per **Track name column** e **Timecode column**, oppure seleziona manualmente quelle corrette. Se il file non contiene una colonna TC, scegli **No timecode — create tracks only**.
3. Controlla il report. Se necessario, modifica il nome della track o il timecode proposto.
4. Seleziona le singole righe oppure usa la casella nell'intestazione della tabella per selezionare tutte le operazioni valide.
5. Premi **Apply changes** e controlla l'esito mostrato per ogni riga.

Le righe con nomi o timecode non validi non sono selezionabili. Le track con tag TC già corrispondente vengono indicate come aggiornate e non vengono modificate. Nella modalità senza TC sono selezionabili solo le nuove track; quelle esistenti restano invariate.

## ReaperConnect

La scheda **ReaperConnect** legge le region di un progetto REAPER, su questo computer o su un altro in rete, e le confronta con le track di Designer.

1. In REAPER apri **Preferences › Control/OSC/web**, aggiungi una **Web browser interface** e annota la porta (di default 8080). Se vuoi, imposta lì username e password. Sul computer di REAPER consenti nel firewall le connessioni in entrata su quella porta.
2. In TrackForge inserisci l'indirizzo IP e la porta del computer REAPER, il frame rate e lo start TC del progetto, poi premi **Test connection**.
3. Premi **Read regions**. Ogni region viene abbinata a una track con la stessa pulizia del nome usata nell'import da file; il TC è l'inizio della region più lo start TC del progetto. Le righe vengono segnate come TC da aggiornare, mancante in Designer, da riparare, conflitto (due region con lo stesso nome di track), allineata o solo in Designer.
4. Se serve, modifica il nome della track nella tabella, seleziona le righe e premi **Apply changes**. Le track presenti solo in Designer e i conflitti non vengono mai modificati.

TrackForge contatta REAPER tramite Designer, quindi il computer REAPER deve essere raggiungibile dalla macchina Designer. La password non viene salvata.

## Auto cues (cue automatiche)

La scheda **Auto cues** aggiunge un tag CUE per ogni track a 30 secondi, nella section 0, quindi prima del tag TC all'inizio della seconda section.

1. Scegli la numerazione: partenza da **0**, **10** o **100** (con incremento opzionale, ad esempio 10, 20, 30), oppure **X.Y.Z**, dove X è la posizione della track (1, 2, 3…) e Y e Z sono valori fissi.
2. Le track sono numerate in ordine di show: prima quelle con tag TC, in ordine di TC, poi quelle senza TC in ordine di nome. Ogni numero di cue si può modificare nella tabella.
3. Ogni numero di cue deve essere unico. Un numero è segnalato come duplicato se un'altra track lo usa già, anche con tag CUE in altre posizioni; `10`, `10.0` e `010` valgono come la stessa cue.
4. Seleziona le righe e premi **Write cues**. Le track che hanno già la stessa cue a 30 s restano invariate, e quelle in cui 30 s non cade nella section 0 vengono saltate.

I numeri di cue seguono lo schema disguise `X`, `X.Y` o `X.Y.Z`. Viene scritto solo il tag CUE a 30 s; section e tag TC non vengono modificati.

## Setlist

La scheda **Setlist** costruisce la scaletta dello show e la scrive in Designer come setlist.

1. Scegli una setlist esistente, oppure **+ New setlist** e un nome. Scegli il transport a cui assegnarla.
2. Imposta l'ordine: trascina le righe o usa le frecce, aggiungi track da **Other tracks** (**Add all** le aggiunge in ordine di TC), oppure leggilo da un documento.
3. **Order from a document** legge una scaletta Excel `.xlsx`, CSV o PDF. I timecode non servono: ogni riga viene abbinata a una track dal nome, ignorando numerazione (`1.`, `#02 -`) e durate (`3:45`). Piccole differenze di scrittura sono accettate e segnate *Similar name*. Le righe senza track (titoli, note, brani nuovi) sono elencate a parte e si può scegliere a mano una track per ciascuna. **Use this order** porta il risultato nella scaletta.
4. **Write setlist to Designer** crea o aggiorna la setlist e la assegna al transport. Le API di Designer possono solo aggiungere track in fondo a una setlist: se le track sono solo aggiunte, TrackForge le accoda; se l'ordine cambia o una track viene tolta, ricostruisce la setlist con lo stesso nome, assegna la nuova ai transport e sposta la vecchia nel cestino di Designer.
5. **Playback** invia comandi al transport scelto tramite le API di Designer: vai a una track (⇥ nella tabella), play, play section, stop, inizio track, track precedente e successiva. La track sul transport è evidenziata. Precedente e successiva seguono la setlist assegnata al transport in Designer.

Un PDF scansionato non contiene testo leggibile: esporta la scaletta dal programma originale. Le setlist automatiche sono mostrate ma non si possono modificare.

## Foglio di progetto

TrackForge può tenere aggiornato un file Excel che descrive tutto il progetto Designer, qualunque sia l'origine delle track (import da file, ReaperConnect, cue automatiche o track create a mano in Designer). Si controlla dalla barra sotto le schede.

1. Il foglio viene salvato nella cartella del plugin TrackForge del progetto (`<cartella progetto>\plugins\TrackForge`). Se la cartella non viene trovata, viene salvato nella cartella del progetto. **Copia il foglio altrove prima di sostituire la cartella del plugin con una nuova versione**, altrimenti viene cancellato insieme ai vecchi file.
2. **Update / create sheet** lo scrive subito. Il file si chiama `<nome progetto>_trackforge.xlsx` e viene creato se non esiste.
3. **Auto-update** è attivo di default: il foglio viene creato all'apertura del plugin e riscritto dopo ogni modifica fatta da TrackForge in Designer (import, ReaperConnect, cue automatiche). Viene riscritto solo se i dati sono cambiati. Disattivalo per aggiornarlo solo con il pulsante.

Il file è formattato per la lettura e la stampa, con il logo TrackForge, il nome del progetto e un'intestazione su ogni foglio:

| Foglio | Contenuto |
| --- | --- |
| `Overview` | Nome e cartella del progetto, ultimo aggiornamento, versione di Designer e riepilogo: track, tag TC, cue, note, media, media con versione più recente, macchine, setlist. |
| `Tracks` | Una riga per track: nome, tutti i tag TC, cue, note (più valori separati da ` \| `), numero di media, section, durata, percorso Designer. |
| `Media` | Una riga per ogni media su un layer: track, layer, tipo di layer, file, **versione in timeline**, stato della versione, tempo della key, inizio e fine del layer, layer disattivati, percorso Designer. |
| `Events` | Una riga per tag TC, cue, nota o altro tag: track, section, tempo dall'inizio della track, tipo, valore. |
| `Setlists` | Una riga per ogni track di ogni setlist, in ordine di scaletta: setlist, posizione, track, tag TC, cue, durata, transport che la usano. |
| `Session` | Le macchine della rete d3 (nome, hostname, IP, ruolo, tipo, versione software, stato) e altre proprietà di sessione fornite da Designer. |

La versione in timeline è quella indicata da Designer per il media, oppure il numero `v###` nel nome del file (ad esempio `intro_v003.mov`). Se nel progetto c'è una versione più alta dello stesso file, lo stato indica *Newer version v### available*.

**Modifiche a mano.** TrackForge ricorda cosa ha scritto l'ultima volta. Se il file è stato modificato a mano, non lo sovrascrive: mostra le celle cambiate e chiede se **Overwrite** (sovrascrivere con i dati di Designer) o **Keep my edits** (mantenere le modifiche; l'aggiornamento automatico va in pausa finché non aggiorni di nuovo). Un file con lo stesso nome non scritto da TrackForge viene trattato allo stesso modo. Chiudi il file in Excel prima di un aggiornamento, perché Windows blocca i file aperti.

## Formato del file

TrackForge cerca una riga di intestazione nelle prime 20 righe. Nei CSV supporta i separatori virgola, punto e virgola e tabulazione. In Excel usa il primo foglio con una riga di intestazione utilizzabile.

Le intestazioni inglesi e italiane più comuni vengono rilevate automaticamente (maiuscole, spazi e ritorni a capo non influiscono):

| Dato | Esempi di intestazione |
| --- | --- |
| Nome track | `Name`, `Song`, `Song Name`, `Track`, `Track Name`, `Segment`, `Title & Dur`, `Cue`, `Traccia`, `Nome traccia`, `Canzone`, `Nome canzone`, `Titolo`, `Titolo brano`, `Nome brano` |
| Timecode | `TC`, `TC Start`, `Start`, `Start Time`, `Timecode`, `Timecode Start`, `LTC`, `Ora inizio`, `Timecode inizio` |

Se un'intestazione manca o ha un nome diverso, le colonne del file vengono comunque mostrate e possono essere associate manualmente. Nei CSV senza intestazioni con righe numerate (numero nella prima colonna e nome nella seconda), TrackForge conserva anche la prima riga come dato e suggerisce la seconda colonna per il nome track.

Il timecode può essere in formato `H:MM:SS:FF`, `HH:MM:SS:FF`, `H:MM:SS` oppure `HH:MM:SS`. Se i frame non sono indicati, TrackForge imposta `00`.

```text
01:23:45:12
01:23:45       -> 01:23:45:00
1:23:45:12
```

Per le intestazioni Excel su più righe, TrackForge preferisce le intestazioni più specifiche della tabella (ad esempio `TITLE & DUR` e `TC START`) rispetto a un'intestazione generale precedente. Il nome della track deriva dal valore selezionato. TrackForge rimuove l'estensione del file, le righe finali di durata come `dur 4'31''` e le terminazioni tecniche riconosciute, ad esempio `_REF MIX`, `_L_MIX`, `_OPEN##_MUSIC` e i dati finali `[chan ...]`.

## Comportamento delle track

- Una nuova track viene creata con una prima section vuota della durata di un minuto; il tag TC viene collocato nella seconda section.
- Nella modalità senza TC, la nuova track mantiene la stessa struttura delle section ma non riceve alcun tag TC. Le track esistenti non vengono modificate.
- Una track esistente non viene ricreata. Il tag TC viene aggiornato solo se il valore importato è diverso.
- Se a una track esistente manca la struttura minima delle section, TrackForge prova a ripristinarla prima di scrivere il tag.
- TrackForge verifica la struttura e il tag risultanti e segnala un errore se Designer non conferma l'operazione.

Prima di applicare una scaletta importante, esegui una prova su una copia del progetto.

## Risoluzione dei problemi

- **Designer non connesso:** apri TrackForge dal progetto Designer in esecuzione e verifica che il progetto sia caricato.
- **TrackForge non compare:** controlla il percorso della cartella plugin, `d3plugin.json` e la presenza della cartella `assets`.
- **L'anteprima non appare:** seleziona la colonna del nome track e una colonna timecode oppure **No timecode — create tracks only**. Verifica che il file contenga una riga di intestazione e righe di dati.
- **Timecode non valido:** usa `H:MM:SS`, `HH:MM:SS`, `H:MM:SS:FF` oppure `HH:MM:SS:FF`; minuti e secondi devono essere compresi tra `00` e `59`.
- **Un'operazione non riesce:** leggi il messaggio di stato della riga e verifica che il progetto sia scrivibile e Designer sia ancora connesso.
- **REAPER non raggiungibile:** verifica che REAPER sia aperto, che la sua web interface usi la porta indicata in TrackForge e che il firewall del computer REAPER consenta le connessioni in entrata dalla macchina Designer. Il dettaglio tra parentesi dopo il messaggio indica l'errore di rete.
- **I TC delle region sono sfasati:** controlla frame rate e start TC del progetto in ReaperConnect; devono corrispondere alle impostazioni del progetto REAPER.
- **Il foglio non viene scritto:** leggi il messaggio nella barra del foglio, che riporta l'errore di Designer. Chiudi il file in Excel, che lo blocca, e verifica che la cartella del plugin sia scrivibile.
- **Il foglio Media o Session è vuoto:** Designer non espone quelle informazioni tramite l'API Python in questa versione; invia il messaggio o uno screenshot allo sviluppatore.

---

Creato da Stefano Petroni
