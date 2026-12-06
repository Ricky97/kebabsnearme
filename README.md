# Shift Calendar

A simple shared calendar for a group of friends. Shift workers mark their day, afternoon and night shifts. Office workers set their regular hours once. Everyone can see who's working and who's free.

## How it works

- **Create a calendar**, then tap **Share** to send the link to your friends. No accounts or sign up. Anyone with the link can view it and add themselves, so keep it in the group.
- **Add yourself.** Pick "Shifts", "Set hours" or "Not working". This is remembered on your phone.
- **Your shifts.** Everyone starts with Day (07–15), Afternoon (15–23), Night (23–07) and Leave. Change the names, codes, times and colours to match your roster, or add your own (e.g. `EVE`, `PDL`, `T`).
- **Fill in your roster.** Tap *Edit my shifts*, pick a shift, then tap the days. Tap a day again to clear it.
- **Regular hours.** For office workers: e.g. Mon–Fri 9–5, every week or every 2 weeks. Marking a shift on a day (like Leave) replaces your regular hours for that day.
- **Who's free.** Tap any day to see what everyone has on and who's free. Tap names at the top to show or hide people. Show just one person to see their roster in big codes.

## Run it locally

Needs Node 18 or newer.

```bash
npm install && npm start
```

Open http://localhost:3000. Without a database, calendars are saved as JSON files in `./data` (change with `DATA_DIR`).

## Hosting

It's set up for Vercel: static files in `public/`, the API in `api/index.js`, routes in `vercel.json`. Set `DATABASE_URL` (or `POSTGRES_URL`) to a Postgres database, e.g. Neon from the Vercel Marketplace. The table is created on first use.
