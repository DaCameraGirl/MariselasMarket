# Private review package

The app can be run locally with `npm start`. Guest mode keeps plans and preferences in the current browser. `npm run invite` creates a single-use invitation for the configured SQLite database. It expires in 24 hours. Share invitations privately with intended reviewers.

Guests can use meal planning, grocery lists, pantry tools, and Cook or Order. They can choose to copy their plans into a new private household during registration or use **Import local household** from an empty owner account later. Family invitations continue to join the existing shared household. **Keep me signed in** extends a registered session for up to 30 days on the current browser. Otherwise the cookie lasts for the browser session, with a 24-hour server-side limit. Signing out revokes the current session.

## Netlify review

Link the repository directory to the dedicated review site. Set `MARKET_ORIGIN` to its exact HTTPS origin and set `MARKET_REQUIRE_ACCOUNT` and `MARKET_SECURE_COOKIES` to `true` in the site's runtime environment. Set `MARKET_ALLOW_GUESTS=true` to open the planning tools to visitors while retaining invited registration and authentication for private household APIs. Use Node.js 24. Start with empty provider configuration and inject only credentials for explicitly approved providers. The build publishes browser assets and the local OCR and barcode libraries. Netlify Functions run the app API, with SQLite state in the site's private Netlify Blobs store. Conditional writes guard against overlapping requests and deploys overwriting newer data.

With an authorized Netlify API token in the operator environment, run `node scripts/netlify-invite.mjs <site-id>` to create an invitation. The first invitation initializes an empty review database. Later invitations use conditional writes against the same database. The command prints a single-use code valid for 24 hours. Share the code privately with the reviewer, who chooses their own app password.

Deploy from the verified commit with `netlify deploy --prod --context production --message "<commit SHA>"`. To verify the HTTPS deployment, set `MARKET_REVIEW_URL` and `MARKET_REVIEW_INVITE` to the review origin and a disposable invitation, then run `npm run test:browser`. The hosted check creates and removes a synthetic account. It covers guest persistence, copying plans during registration, session cookies, and rejection of signed-out access to private household APIs.

## Container review

The container starts in invitation-only mode with secure cookies. Keep its HTTP port behind the HTTPS ingress and set `MARKET_ORIGIN` to the exact external origin. Use one application instance with a durable private SQLite volume. Back up the database with SQLite’s online backup procedure or with the app stopped. Give the container’s `node` user write access to the volume. Mount the runtime environment secrets and private approval file through the operator’s secrets mechanism.

```sh
docker build -t mariselas-market-review .
# Set MARKET_ORIGIN to the approved HTTPS origin before bringing up the container.
# Provision and mount /var/lib/mariselas-market as a durable private volume.
```

Run the invitation command with the same volume and environment as the running application. Verify the host’s TLS certificate, ingress policy, invite redemption, authentication persistence, service worker installation, and unauthenticated API response before distributing the link. Run provider verification separately as authorized scopes arrive.
