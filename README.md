# Shift Calendar

A simple shared calendar for a group of friends. Shift workers mark their day, afternoon and night shifts. Office workers set their regular hours once. Everyone can see who's working and who's free.

## How it works

No accounts or sign up. Getting set up takes three steps:

1. **Create your profile.** Name, colour, and whether you work shifts, set hours, or aren't working. It's saved on your phone and reused for every calendar you join.
2. **Set your working hours.** Shift workers check their shift times (Day, Afternoon, Night, Leave, or add your own). Office workers set their days and hours once.
3. **Join a shared calendar.** Start a new one and tap **Invite** to send the link, or open a link a friend sent you. Anyone with the link can view and join, so keep it in the group.

Once you're in:

- **Just me / Everyone.** Just me shows only your own calendar with big shift codes and monthly totals. Everyone shows the whole group; tap names to hide people.
- **Mark my shifts.** Pick a shift, then tap or drag across the days. Tap a day again to clear it. A shift on a day (like Leave) replaces your regular hours for that day.
- **Life events.** Tap a day, then **+ Event** for dinners, birthdays, appointments or trips (use "Until" for more than one day). Tick "I'm not free" to show as busy. Private events show as "Busy" to friends, and the details stay on your phone only.
- **Who's free.** Tap any day to see what everyone has on and who's free.
- **New phone?** Open the link and tap your name under "Already joined on another phone?".

## Run it locally

Needs Node 18 or newer.

```bash
npm install && npm start
```

Open http://localhost:3000. Without a database, calendars are saved as JSON files in `./data` (change with `DATA_DIR`).

## Hosting

It's set up for Vercel: static files in `public/`, the API in `api/index.js`, routes in `vercel.json`. Set `DATABASE_URL` (or `POSTGRES_URL`) to a Postgres database, e.g. Neon from the Vercel Marketplace. The tables are created on first use.

Settings (environment variables):

- `DATABASE_URL`: Postgres connection string. Without it, data is saved as JSON files.
- `DATA_DIR`: where the JSON files go when there's no database (default `./data`).
- `ADMIN_USERS`: usernames that can open the admin page at `/admin`, comma separated, e.g. `alice,bob`. If it's empty, the first person to sign up is the admin.
