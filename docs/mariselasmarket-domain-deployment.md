# mariselasmarket.com deployment

Status: live on the dedicated Cloudflare tunnel. The Compass Ultra DNS migration was canceled. Do not change `compassultra.com`, its Vercel site or Auth0 configuration, or any CheetahLab or Pulse infrastructure.

The Cloudflare zone is on the **Free Website** plan and uses `bailey.ns.cloudflare.com` and `merlin.ns.cloudflare.com`. Its apex CNAME targets the dedicated `mariselas-market-cheetahcloud` tunnel. The tunnel token remains private on CheetahCloud. The new domain had no mailboxes or forwarding aliases. CheetahCloud app 5 has `MARKET_ORIGIN=https://mariselasmarket.com` in its running container. Public HTTPS and signed-out household denial were verified. The hosted desktop and mobile browser check passed for guest planning, household registration and sync, OCR, and offline recovery without requiring installation.

## Baseline (11 December 2026)

`mariselasmarket.com` currently delegates to Namecheap BasicDNS (`dns1.registrar-servers.com`, `dns2.registrar-servers.com`). The apex has Namecheap's parking A record `162.255.119.189`; `www` is a Namecheap parking CNAME. The apex also publishes Namecheap forwarding MX records and `v=spf1 include:spf.efwd.registrar-servers.com ~all`. No parent DS or apex CAA was returned by public DNS queries. Public DNS cannot reveal whether any forwarding aliases exist; confirm in Namecheap before changing delegation.

The existing application is running on CheetahCloud's private port 18101. `/api/status` returned 200 and a signed-out `/api/family/members` request returned 401. It has no verified public HTTPS address yet. Keep private credentials and the household database on CheetahCloud.

## Cloudflare free plan staging

1. Sign in to the intended Cloudflare account, inspect whether this zone already exists, and select the **Free** plan. Record its assigned nameservers. Review the Namecheap Advanced DNS and Mail Settings inventory before importing anything; parking records are intentionally replaced. Preserve any non-default records or mail service discovered there.
2. Create or select a tunnel dedicated to **CheetahCloud**. Do not reuse a CheetahLab or Pulse tunnel. The installed `cheetahcloud-tunnel` service is waiting for its token in `/home/cheetahcloud/config/cloudflared.token`, owned by `cheetahcloud` with mode 0600. Store the token there through a private channel, never in the repository or command output. Start the unit and confirm a healthy connector.
3. Configure the tunnel's public hostname `mariselasmarket.com` to the existing CheetahCloud app origin `http://127.0.0.1:18101`. In the new zone the apex should be a proxied/flattened CNAME to this tunnel's `<UUID>.cfargotunnel.com` target. Do not copy the Namecheap parking A record. If `www` is used, redirect it to the apex over HTTPS using a free Cloudflare Redirect Rule; otherwise leave it unpublished rather than serving a parking site.
4. Check the Namecheap forwarding inventory. If no addresses are used, omit the old Namecheap MX and SPF from the Cloudflare zone. If addresses are in use, stage equivalent free Cloudflare Email Routing destinations and rules, verify every destination, and test delivery during cutover. Do not assume Namecheap forwarding persists after delegation. Do not publish duplicate SPF records. Keep Namecheap's old settings available for rollback and DNS cache overlap.
5. Configure the app's `MARKET_ORIGIN=https://mariselasmarket.com` on CheetahCloud, retaining secure cookies, account requirements, guest policy, persistent storage, and existing secrets. **Deploy** this app to apply the environment change; a lifecycle restart can reuse the old container environment. Check `MARKET_ORIGIN` inside the running container and confirm private health.
6. Compare all records on Cloudflare's assigned nameservers with the Namecheap inventory. Confirm there is no DS mismatch and no accidental purchase or paid feature. Switch only **this new domain's** nameservers to `bailey.ns.cloudflare.com` and `merlin.ns.cloudflare.com` when the mail inventory is confirmed. Leave Compass Ultra's delegation unchanged.

## Verification and publication

After delegation resolves through Cloudflare, verify the real `https://mariselasmarket.com` certificate and page, account and guest flows, signed-out API denial, persistent household data, and application navigation on desktop and mobile. Check that the tunnel stays connected across a service restart. Test `www` redirect if configured. If mail routes exist, test each from an independent external sender. Only after these checks, change both GitHub Pages **Open the app** links to the verified HTTPS address, run the relevant tests, commit and push, then check the live Pages links. Leave Netlify disabled.

CheetahCloud assigns a new host port on deployment while replacing the old container. After each Market deployment, run `scripts/sync_market_tunnel_origin.py` on CheetahCloud as `cheetahcloud` to update only this tunnel's ingress to the current healthy app port. Verify public HTTPS again before considering the deployment complete. This script requires a scoped Cloudflare API token; if the temporary deployment token has been revoked, supply a new scoped token through a secure channel for a future deployment.

## Rollback

Before delegation, save the original Namecheap records, mail settings and nameservers. If the new route fails, first correct the tunnel, app origin or Cloudflare DNS while keeping the zone active. If delegation must be reverted, restore the saved Namecheap DNS and forwarding settings and set nameservers back to `dns1.registrar-servers.com` and `dns2.registrar-servers.com`. Keep both old and new routing available while resolver caches expire. Verify the app or published link does not point users to a broken destination; if Pages was already updated, restore its last working destination and push. Remove the temporary Cloudflare API token from CheetahCloud and revoke it in the Cloudflare dashboard after deployment. Do not change Compass Ultra, CheetahLab or Pulse during rollback.

## References

- [Cloudflare Tunnel public hostname and DNS](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/routing-to-tunnel/dns/)
- [Cloudflare full DNS setup](https://developers.cloudflare.com/dns/zone-setups/full-setup/setup/)
- [Cloudflare Email Routing](https://developers.cloudflare.com/email-service/get-started/route-emails/)
- [Namecheap forwarding requirements](https://www.namecheap.com/support/knowledgebase/article.aspx/308/2214/how-to-set-up-free-email-forwarding/)
