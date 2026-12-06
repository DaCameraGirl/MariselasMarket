# Private review package

The app can be run locally with `npm start`. `npm run invite` creates a single-use invitation for the configured SQLite database. It expires in 24 hours. Share invitations privately with intended reviewers. The app’s default local mode also supports a browser-only guest household. Create an account and choose **Import local household** to move an existing local household into a new empty account.

For a hosted review use an owner-approved HTTPS origin and a durable private volume. The container starts in invitation-only mode with secure cookies. Keep its HTTP port behind the HTTPS ingress and set `MARKET_ORIGIN` to the exact external origin. Restrict ingress to reviewers through the approved infrastructure where available. Use a single application instance with the SQLite volume. Back up the database with SQLite’s online backup procedure or with the app stopped. Give the container’s `node` user write access to the volume. Runtime environment secrets and the private approval file can be mounted in the operator’s normal secrets mechanism.

```sh
docker build -t mariselas-market-review .
# Set MARKET_ORIGIN to the approved HTTPS origin before bringing up the container.
# Provision and mount /var/lib/mariselas-market as a durable private volume.
```

Run the invitation command with the same volume and environment as the running application. Verify the host’s TLS certificate, ingress policy, invite redemption, authentication persistence, service worker installation, and unauthenticated API response before distributing the link. Run provider verification separately as authorized scopes arrive.

The package is prepared for deployment. This workspace currently has no usable Sites connection, authorized Git remote, or confirmed private hosting destination.
