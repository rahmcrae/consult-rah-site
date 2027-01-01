# Lab events: setup

Beat Lab and the Lab keys can count how people use them: which sounds play, which notes, which
controls get turned (in coarse buckets like "bright" or "up"), play and stop, and recordings. It's
anonymous, with no cookies, no IDs and no IP addresses stored. Browsers that send Do Not Track or
Global Privacy Control are never counted.

Cloudflare Web Analytics can't count clicks like these, so a small free Cloudflare Worker receives
the totals and writes them to Workers Analytics Engine. The site's counting stays off until the
Worker's address is in the pages.

## 1. Deploy the Worker (about 10 minutes)

You need Node.js and your Cloudflare account (the same one that runs Web Analytics).

```bash
cd tools/lab-events
npx wrangler login
npx wrangler deploy
```

`wrangler login` opens Cloudflare in your browser to sign in. `wrangler deploy` reads `wrangler.toml`,
creates the Worker `consult-rah-lab-events` and the Analytics Engine dataset `consult_rah_lab_events`,
and prints the Worker's address, something like `https://consult-rah-lab-events.<your-subdomain>.workers.dev`.

The free Workers plan covers 100,000 requests a day. The page sends one small batch every 15 seconds
while someone plays, so that's plenty.

## 2. Connect the pages

Paste the Worker address into the `content=""` of `<meta name="lab-events">` in both
`drum-machine.html` and `lab/index.html`, or send it to Claude for a small PR.

## 3. Check it's counting

Play a beat on the live site for 20 seconds, then in the Cloudflare dashboard go to
**Workers & Pages > consult-rah-lab-events > Logs** to see requests arrive. To query the data, create an
API token with **Account Analytics: Read**, then:

```bash
curl "https://api.cloudflare.com/client/v4/accounts/<ACCOUNT_ID>/analytics_engine/sql" \
  -H "Authorization: Bearer <TOKEN>" \
  -d "SELECT blob1 AS event, blob3 AS voice, SUM(_sample_interval * double1) AS times
      FROM consult_rah_lab_events WHERE timestamp > NOW() - INTERVAL '1' DAY
      GROUP BY event, voice ORDER BY times DESC"
```

## What each row holds

| Column | Meaning |
| --- | --- |
| `index1`, `blob1` | event: play, stop, hit, key, control, record_start, record_done, send |
| `blob2` | page: beat-lab or lab |
| `blob3` | voice or note: kick, snare, hat, D5 ... |
| `blob4` | control: tune, decay, tone, volume, tempo, swing, reset |
| `blob5` | bucket: up, down, bright, dark, 100s ... |
| `double1` | how many times, in that batch |

Analytics Engine keeps data for 3 months, so copy it into your own warehouse to keep history.

## Into the consult-rah-analytics pipeline (later)

The private `consult-rah-analytics` repo already loads Cloudflare Web Analytics into MotherDuck. A
fourth source would follow the same pattern:

1. `ingestion/pipelines/lab_events.py`: query the Analytics Engine SQL API daily (same token idea as
   above) for yesterday's rows, grouped by day, event, page, voice, control and bucket, and load them
   into `raw_lab_events`.
2. `dbt/models/staging/lab/stg_lab__events.sql`: rename the blob columns to the names above.
3. `dbt/models/marts/fct_lab_usage_daily.sql`: daily plays, hits per voice, most-used controls and
   recordings, joinable to page views in `fct_web_pages_daily`.

## Turning it off

Empty the `<meta name="lab-events">` values (counting stops at once), and delete the Worker in the
dashboard if you want it gone.
