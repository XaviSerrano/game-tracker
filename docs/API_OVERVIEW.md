# API Overview

GameTracker has one API: the Express service in `backend/src/server.ts`.
PostgreSQL access is implemented in `backend/src/db.ts`; IGDB access is
implemented in `backend/src/services/igdb.ts`. FastAPI and its separate SQLite
API have been retired.

The SPA uses relative `/api/*` URLs. In development Vite proxies requests to
Express at `http://localhost:3001`; Vercel rewrites them to the Render service.
The browser therefore uses the frontend origin for API calls and the session
cookie. The Android app uses Capacitor's native HTTP client to call the Render
origin directly.

## Routes

`Auth` indicates routes requiring the `gt_session` cookie or a bearer token.

| Method | Route | Purpose | Auth |
|---|---|---|---|
| GET | `/health` | Service health check | No |
| POST | `/api/auth/register` | Register a user and create a session | No |
| POST | `/api/auth/login` | Authenticate and create a session | No |
| POST | `/api/auth/google` | Verify a Google ID token and create a session | No |
| POST | `/api/auth/forgot-password` | Request a password-reset link | No |
| POST | `/api/auth/reset-password` | Set a password with a reset token | No |
| POST | `/api/auth/logout` | Revoke the current session | Yes |
| POST | `/api/auth/delete-account` | Delete the current account after password or Google re-verification | Yes |
| GET | `/api/auth/me` | Return the current user | Yes |
| GET | `/api/steam/status` | Check whether the current user has connected Steam | Yes |
| POST | `/api/steam/connect` | Start Steam OpenID linking and return the Steam authorization URL | Yes |
| GET | `/api/steam/callback` | Verify Steam OpenID and link the returned Steam account | No (signed state) |
| POST | `/api/steam/import` | Import owned Steam games, playtime and wishlist entries | Yes |
| DELETE | `/api/steam/connect` | Disconnect the linked Steam account | Yes |
| GET | `/api/playstation/status` | Check whether the current user has connected PlayStation | Yes |
| POST | `/api/playstation/connect` | Exchange a supplied NPSSO for an encrypted PSN refresh token | Yes |
| POST | `/api/playstation/import` | Import PS4/PS5 purchases, played games and playtime | Yes |
| DELETE | `/api/playstation/connect` | Disconnect the linked PlayStation account | Yes |
| GET | `/api/xbox/status` | Check whether the current user has connected Xbox | Yes |
| POST | `/api/xbox/connect` | Start Microsoft OAuth for Xbox account linking | Yes |
| GET | `/api/xbox/callback` | Exchange the Microsoft authorization code and link the Xbox account | No (signed state) |
| POST | `/api/xbox/import` | Import matching games from the user's Xbox inventory | Yes |
| DELETE | `/api/xbox/connect` | Disconnect the linked Xbox account | Yes |
| GET | `/api/auth/methods` | Return the current user's available sign-in methods | Yes |
| GET | `/api/users?search=...` | Search public usernames | No |
| GET | `/api/users/:id` | Read a public profile and follow counts | No |
| PUT | `/api/users/profile` | Update the current profile | Yes |
| GET | `/api/users/:id/library` | Read a user's library | No |
| GET | `/api/users/:id/stats` | Read user statistics | No |
| GET | `/api/social/feed` | Read public or following activity | No |
| POST | `/api/social/follow/:userId` | Follow/unfollow a user | Yes |
| GET | `/api/social/followers/:userId` | List followers | No |
| GET | `/api/social/following/:userId` | List followed users | No |
| GET | `/api/discover/home` | Load IGDB Discover sections | No |
| GET | `/api/discover/popular?page=0` | Load 18 popular-now games per page | No |
| GET | `/api/games/search` | Search IGDB with filters and pagination | No |
| GET | `/api/games` | Compatibility catalog search | No |
| GET | `/api/games/igdb/search?q=...` | Compatibility IGDB text search | No |
| GET | `/api/igdb/genres` | List IGDB genres | No |
| GET | `/api/igdb/platforms` | List all IGDB platforms | No |
| GET | `/api/games/genres` | List genres used by games | No |
| GET | `/api/games/:id` | Read a game detail | No |
| POST | `/api/games/import/:id` | Fetch and persist a game from IGDB | No |
| POST | `/api/library` | Add or update a library entry | Yes |
| PUT | `/api/library/:id/wishlist` | Set wishlist membership independently of progress | Yes |
| DELETE | `/api/library/:id` | Remove a library entry | Yes |
| GET | `/api/reviews/:gameId` | List a game's reviews | No |
| POST | `/api/reviews` | Publish a review | Yes |
| POST | `/api/reviews/:id/like` | Toggle a review like | Yes |
| GET | `/api/lists?userId=...` | List public lists, optionally by owner | No |
| GET | `/api/lists/:id` | Read a list and its games | No |
| POST | `/api/lists` | Create a list | Yes |
| PUT | `/api/lists/:id` | Update an owned list | Yes |
| DELETE | `/api/lists/:id` | Delete an owned list | Yes |

`POST /api/auth/delete-account` requires either `{ "password": "..." }` or
`{ "googleCredential": "..." }` for an account linked to Google. It returns 204
on success, revokes all sessions through deletion, removes account-owned
content and follows, and removes the user's likes from other reviews. Security
events remain with their user reference set to null; IP and user-agent fields
are retained. A failed cleanup rolls back the deletion.

For `/api/games/search`, the `newest` and `rating` sorts only include games
released already or due within 14 days, with at least one meaningful IGDB
interest signal: 25 ratings, 10 hypes, or 25 follows. The `rating` sort also
requires at least 100 ratings so its score is meaningful. Results are ordered by
release date or rating, respectively.

## IGDB behavior

All game discovery requests use the single Node service. It caches the Twitch
OAuth token, coalesces duplicate in-flight requests, serializes IGDB requests,
normalizes game data, and caches catalog and taxonomy results. Credentials must
remain in the backend environment; never expose them through `VITE_*` variables.

## Persistence

PostgreSQL is the only supported application database. The Express service
initializes its schema idempotently at startup. The former FastAPI routes used a
different, local SQLite database and did not share Express contracts or data.

Library entries include `isInWishlist` independently of `status`. Existing
`WISHLIST` entries are migrated on startup. To change only wishlist membership,
send `{ "enabled": true }` or `{ "enabled": false }` to
`PUT /api/library/:id/wishlist`; the response contains `userGame` (or `null`
when an otherwise empty wishlist-only entry was removed). Progress, ratings,
hours, notes and dates are preserved.
