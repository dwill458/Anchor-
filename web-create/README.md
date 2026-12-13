# Anchor Web Creator — `create.anchorintentions.com`

A focused Web2App funnel: intention → live 49-point geometry → style → account → dressed Anchor → web paywall → app handoff.
Next.js (App Router) · TypeScript · Tailwind CSS 4. Vision, Chart, Practice and app navigation are mobile-only and intentionally absent.

```bash
cp .env.local.example .env.local   # fill in values
npm install
npm run dev                        # http://localhost:3000
npx tsc --noEmit && npm run lint && npm run build
```

## Flow

| Step | Screen | Network |
| --- | --- | --- |
| 0 | `?src=` + UTM / click IDs → `sessionStorage` (`src/lib/attribution.ts`) | none |
| 1 | Intention + live distillation + line on the 1–49 square (`src/lib/geometry.ts`) | **none** |
| 2 | Style cards (static SVG previews drawn with the user's own line). Draft → `localStorage` | none |
| 3 | Firebase Auth gate (Google · Apple · email+password · email link) → `POST /api/web/anchors/create` with a pulsing “forging” state | Firebase, API |
| 4 | Reveal + RevenueCat Web Billing offer, reserved print slot, soft exit | RevenueCat |
| 5 | Handoff: QR + both badges on desktop; single matching store button on iOS/Android | none |

Geometry mirrors the mobile Venus grid (`anchor/mobile/src/utils/sigil/traditional-generator.ts`): letters → remove vowels → remove duplicates (first kept) → A=1 … Z=26 on the 7×7 square → one continuous path. Keep the two in sync.

### Draft survival
The draft (`intentionText`, `distilledLetters`, `geometryData`, `styleId`) is saved on entering Step 2 and on every style change. Tapping **Forge & Save** also sets `anchor_web_pending_forge`; when the page loads with that flag, a draft and a signed-in user (after a Google/Apple redirect, an email link, or a reload), forging resumes on its own. Both are cleared once the backend confirms the save. Geometry is recomputed from the text on load rather than trusted from storage.

## Backend contract

Server: `backend/src/api/routes/web.ts` + `backend/src/services/WebCreatorService.ts`. Client: `src/lib/api.ts`.
All requests send `Authorization: Bearer <Firebase ID token>`. Responses are `{ success, data }` or `{ success: false, error: { code, message, details?, retryAfterSeconds? } }`.

**`POST /api/web/anchors/create`**: the body the web sends:

```jsonc
{
  "intentionText": "I move through my days with calm focus",
  "distilledLetters": ["M","V","T","H","R","G","Y","D","S","W","C","L","F"],
  "baseSigilSvg": "<svg viewBox=\"0 0 100 100\" … color=\"#FFFFFF\"><g><path stroke=\"currentColor\" …/></g></svg>",
  "styleChoice": "cosmic",          // src/lib/styles.ts, legacy ids only (see below)
  "structureVariant": "balanced",
  "category": "custom",
  "source": "pinterest"             // ?src= (or utm_source) slugged to [a-z0-9._:/-], ≤64
}
```

- `201` new / `200` replay → `data: { anchor: { id, intentionText, styleChoice, enhancedImageUrl, baseSigilSvg, … }, revenueCatAppUserId, hasActivePro, replayed }`. `hasActivePro` skips the paywall.
- `403 LIMIT_REACHED` → `error.details: { existingAnchor, revenueCatAppUserId, hasActivePro }`. The web shows that Anchor and the paywall, and keeps the draft because nothing new was saved.
- `409 WEB_CREATE_IN_PROGRESS` / `CREATION_IN_PROGRESS`, `503 GENERATION_BUSY`, `504 GENERATION_TIMEOUT` and client timeouts are retried automatically with the **identical body** for up to 5 minutes. The server derives an idempotency key from user + SVG + style + intention, so retries replay instead of paying for a second generation.
- Every other code (`DRESSING_FAILED`, `AI_RATE_LIMITED`, `EMAIL_VERIFICATION_REQUIRED`, …) maps to a calm message in `forgeErrorMessage` (`src/components/CreatorFlow.tsx`), with a retry button.

**`GET /api/web/me?refresh=1`** is called right after a successful web checkout to bust the backend's 60 s entitlement cache.

**Styles:** the backend accepts `*_v2` (Anchor 2.0) ids only when `ENABLE_ANCHOR2_STYLES=true`, so the picker uses legacy ids: `cosmic`, `gold_leaf`, `porcelain`, `velvet_ember`, `botanical_etching`, `ink_brush`.

**Geometry note:** the web draws on the 7×7 Venus square, but the backend currently saves web Anchors with `planetaryTier: 'saturn'`. The app displays the stored `baseSigilSvg`, so nothing renders wrong, but the tier metadata is inaccurate until the backend sets `'venus'` for `createdVia: 'web'`.

## RevenueCat Web Billing
`Purchases.configure({ apiKey: NEXT_PUBLIC_REVENUECAT_WEB_KEY, appUserId: revenueCatAppUserId })`, using only the id the backend returns. `src/lib/billing.ts` refuses empty and `$RCAnonymousID` ids. Packages come from the current offering, or from `NEXT_PUBLIC_REVENUECAT_OFFERING_ID` if set. Annual is listed first, and the trial label comes from the product's `freeTrialPhase`. Entitlements are granted by RevenueCat, so the mobile app sees Pro after it signs in with the same account.

## Auth domain (production)
Google and Apple sign-in use a popup on desktop and a full-page redirect on mobile. Redirects break on modern Safari/Chrome when `authDomain` is a different site, so in production:

1. Set `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=create.anchorintentions.com`. `next.config.ts` proxies `/__/auth/*` and `/__/firebase/*` to `<project>.firebaseapp.com`. This needs a Node host that runs Next rewrites (Vercel, Netlify's Next runtime, etc.), not a static export.
2. Firebase console → Authentication → Settings → Authorized domains: add `create.anchorintentions.com`.
3. Google OAuth client: add `https://create.anchorintentions.com/__/auth/handler` as a redirect URI. Apple Services ID: add the domain and the same return URL.
4. Email link: enable "Email link (passwordless)" in Firebase. Hide any method the project doesn't use with `NEXT_PUBLIC_AUTH_*=false`.

## Analytics (PostHog)
Off unless `NEXT_PUBLIC_POSTHOG_KEY` is set, and lazy-loaded. Events: `web_create_started`, `geometry_generated`, `style_selected`, `auth_started`, `auth_completed`, `anchor_dressed`, `paywall_viewed`, `checkout_started`, `checkout_completed`, `handoff_viewed`. Attribution is registered as super properties (`utm_*`, `attr_src`, …) and also sent on each event. After the save, the person is identified by `revenueCatAppUserId`. The mobile app identifies PostHog and calls `RevenueCatService.logIn` with the backend `user.id`, so the backend must return that same `user.id` as `revenueCatAppUserId`.

## Feature flags
- `NEXT_PUBLIC_FEATURE_PRINT_ORDERS` (default off): shows the reserved “Order a Framed Print” slot (`src/components/PrintOrderSlot.tsx`) under the paywall CTA.
