# Todis — Turni & Cassa

App web installabile (PWA) per turni, ore, ferie e cassa. Dati e accessi su Supabase.

## File
- `index.html`, `app.js` — l'app
- `manifest.webmanifest`, `sw.js`, `icons/` — installazione su telefono
- `supabase/schema.sql` — tabelle e permessi (**già applicato** al progetto Todis_Carini)

## Ruoli
- **Capo**: vede e modifica tutto, approva gli accessi.
- **Dipendente**: vede i turni di tutti, le proprie ore e paga, richiede le ferie.
- **In attesa**: nuovo account, non vede nulla finché un capo non lo approva.

## Primo avvio
1. Supabase → Authentication → Sign In / Providers → Email: disattivare "Confirm email".
2. Pubblicare la cartella su un indirizzo https (es. GitHub Pages).
3. I due capi si registrano; il primo ruolo "capo" si assegna dal database.

## Installare sul telefono
- Android (Chrome): menu ⋮ → Installa app.
- iPhone (Safari): Condividi → Aggiungi alla schermata Home.
