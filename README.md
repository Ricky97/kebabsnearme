# Shift Calendar

A simple shared calendar for a group of friends. Shift workers mark their day, afternoon and night shifts. Office workers set their regular hours once. Everyone can see who's working and who's free.

## How it works

- **Create a calendar**, then tap **Share** to send the link to your friends. No accounts or sign up. Anyone with the link can view it and add themselves, so keep it in the group.
- **Add yourself.** Pick "Shifts", "Set hours" or "Not working". This is remembered on your phone.
- **Your shifts.** Everyone starts with Day (07–15), Afternoon (15–23), Night (23–07) and Leave. Change the names, codes, times and colours to match your roster, or add your own (e.g. `EVE`, `PDL`, `T`).
- **Fill in your roster.** Tap *Edit my shifts*, pick a shift, then tap the days. Tap a day again to clear it.
- **Regular hours.** For office workers: e.g. Mon–Fri 9–5, every week or every 2 weeks. Marking a shift on a day (like Leave) replaces your regular hours for that day.
- **Who's free.** Tap any day to see what everyone has on and who's free. Tap names at the top to show or hide people. Show just one person to see their roster in big codes.

## Run it

Needs Node 18 or newer. No dependencies.

```bash
npm start
```

Open http://localhost:3000. Set `PORT` to change the port and `DATA_DIR` to change where calendars are saved (default `./data`, one JSON file per calendar).

## Hosting

Any host that runs Node and keeps files on disk works, e.g. Render, Railway or Fly.io (attach a small persistent disk and point `DATA_DIR` at it), or a home server / Raspberry Pi. Back up the `data` folder to keep your calendars safe.
