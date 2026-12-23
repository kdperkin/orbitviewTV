# Orbit View Creator Hub

The new /creators.html page is intentionally separate from Live TV and Movies.
It has platform/category filters, an editable featured creator directory, official
embed playback for videos and streams, and an Orbit Originals catalog.

## Providers

Set the following encrypted/sensitive environment variables on the Orbitview
Vercel project (production and preview if desired). Do not commit keys:

- YOUTUBE_API_KEY — YouTube Data API v3, from Google Cloud.
- TWITCH_CLIENT_ID / TWITCH_CLIENT_SECRET — Twitch developer application.
- KICK_CLIENT_ID / KICK_CLIENT_SECRET — Kick developer application.

YouTube public channel feeds provide recent uploads for the curated channels
when a Data API key is not configured. Other sources fall back to the curated
directory and official links until credentials are supplied. Live API queries
are made on the server only and cached for five minutes. Search usage is subject
to provider quotas. Kick search is limited to current live results plus exact
channel slugs. Provider content is not copied or restreamed.

## Curation

Edit creator-catalog.json to select featured creators. Orbit Originals is reserved
for creators who have agreed to be featured as originals and rights-cleared
channels. Add an entry to originals with fields id, name, category (gaming,
podcast, lifestyle or music), description, url, optional thumbnail, and
published:true. The channel URL must use HTTPS. Only approved entries with
published:true are public. No creator is represented as an Orbit Originals
partner by default. This is a catalog, not creator registration or video storage;
add authenticated creator onboarding and video hosting/scheduling separately.

## Category image credits

Free Unsplash photos:
- Gaming: https://unsplash.com/photos/zpkCxSHS1Rk
- Podcast: https://images.unsplash.com/photo-1650513737281-882e597ee5e5
- DJ: https://unsplash.com/photos/tnfmwaj-nuo
- Lifestyle: https://unsplash.com/photos/aHcQk7dqVrI
