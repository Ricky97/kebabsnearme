# Kebabs Near Me

[kebabsnearme.com](https://kebabsnearme.com)

Open it. It shows you the closest kebab shop that is open right now. That's all it does.

## How it works

One static file, no build step, no dependencies, no tracking.

1. Asks for your location the moment the page loads.
2. Queries [Overpass](https://overpass-api.de) for kebab shops around you
   (`cuisine=kebab|doner|shawarma|gyros|…`, plus fast food and restaurants whose
   name matches).
3. Works out which of them are open *at this exact moment* by evaluating their
   OpenStreetMap `opening_hours` tag.
4. Shows the nearest open one, with walking distance and a directions link.

If nothing open is found within 3 km it retries at 12 km, then 40 km.

## Open right now, honestly

`opening_hours` is a small language of its own. The evaluator in `index.html`
handles the parts that matter in practice — `24/7`, day ranges and lists
(`Mo-Fr`, `Mo,We,Fr`, `Fr-Mo`), multiple daily windows
(`11:00-14:00,17:00-23:00`), hours running past midnight (`18:00-04:00`,
including into the next week), and `off` / `closed` exceptions that override
earlier rules.

It deliberately refuses to guess. Anything it can't evaluate with confidence —
open-ended hours (`11:00+`), `sunset`, seasonal rules, comments — is treated as
*unknown*, never as open. A shop is only labelled "Open now" when the data
actually says so. If no open shop can be confirmed, the nearest one is shown
clearly marked "Hours unknown" rather than pretending.

Hours come from OpenStreetMap, so they're only as accurate and as current as
the map. Consider the badge a strong hint, not a guarantee.

## Development

There is nothing to install. Open `index.html` in a browser, or serve the
folder over HTTP. Geolocation needs a secure context — `localhost`, `file://`
and HTTPS all qualify.

Deployed from `main` via GitHub Pages; `CNAME` points at the custom domain.

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
