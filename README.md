# Shift Calendar

A simple shared calendar for a group of friends. Shift workers mark their day, afternoon and night shifts. Office workers set their regular hours once. Everyone can see who's working and who's free.

## How it works

You make an account once (a username and password), then sign in on any phone. Getting set up takes three steps:

1. **Create your profile.** Your name, a username and password, your colour, and whether you work shifts, set hours, or aren't working.
2. **Set your working hours.** Shift workers check their shift times (Day, Afternoon, Night, Leave, or add your own). Office workers set their days and hours once.
3. **Join a shared calendar.** Start a new one and tap **Invite** to send the link, or open a link a friend sent you. Anyone with the link can view and join, so keep it in the group.

Once you're in:

- **Just me / Everyone.** Just me shows only your own calendar, with your shifts in big letters and monthly totals. Everyone shows the whole group; tap names to hide people.
- **Mark my shifts.** Pick a shift at the bottom, then tap or drag across the days. Tap a marked day again to clear it. Office workers see **Mark leave or changes** instead, with Leave picked first. A shift on a day (like Leave) replaces your regular hours for that day.
- **Month, Week, Day, List.** Switch views at the top of the calendar. Week and Day lay things out by the hour (overnight shifts carry on into the next morning). List shows what's coming up. Swipe or use the arrows to move.
- **The + button** adds an event, a shift on one day, or lots of shifts at once. In Week or Day, tap an empty time to add something there.
- **Life events.** Dinners, birthdays, appointments or trips ("Ends" for more than one day). They can repeat every day, week, 2 weeks, month or year. Tap one to see it, then Edit or Delete (just that day, or every repeat). Tick "I'm not free then" to show as busy. Private events show as "Busy" to friends; only you see the details, on any phone you're signed in on.
- **Who's free.** Tap any day to see what everyone has on and who's free.
- **Your shifts and hours.** Tap your name at the bottom of a calendar to change your shifts, regular hours, or leave the calendar.
- **My account.** Change your name and colour (in all your calendars), change your password, sign out, or delete your account.
- **New phone?** On a phone where you're signed in, open **My account** and tap **Get a sign-in code**. On the new phone, tap **Sign in**, then **Sign in with a code**. Or just sign in with your username and password.
- **Admin page.** Admins can open `/admin` to see everyone's accounts and calendars, make sign-in codes, reset passwords, rename or delete calendars, and remove people. Who counts as an admin is set with `ADMIN_USERS` (see Settings below).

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
