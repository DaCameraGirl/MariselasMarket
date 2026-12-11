# compassultra.com DNS migration plan

Status: **draft, no nameserver change authorized**. Prepared 11 December 2026. This plan cannot be declared cutover ready until the registrar's complete DNS and forwarding inventory, the Vercel project settings, and the new Cloudflare zone have been compared. Keep CheetahLab, Pulse, and their DNS, tunnels, and hosts untouched.

## Current observed state

These are public observations, not a full zone export. DNS TTLs were about 1800 seconds when checked.

| Name / service | Current observation | Planned disposition |
| --- | --- | --- |
| `compassultra.com` NS | `dns1.registrar-servers.com`, `dns2.registrar-servers.com` (Namecheap BasicDNS) | Retain until all preflight gates pass. Save as rollback delegation. |
| `@` A | `76.76.21.21` | Copy to Cloudflare, DNS only. Confirm Vercel project's assigned record before cutover. |
| `www` CNAME | `cname.vercel-dns.com` | Copy to Cloudflare, DNS only. Confirm Vercel project's assigned record before cutover. |
| `@` MX | `eforward1`, `eforward2`, `eforward3.registrar-servers.com` at priority 10; `eforward4` at 15; `eforward5` at 20 | Namecheap forwarding will need replacement in the new zone. Keep old forwarding configured through propagation and rollback window. |
| `@` TXT | `v=spf1 include:spf.efwd.registrar-servers.com ~all` | Replace or merge only after identifying every outbound sender. Do not publish two SPF records. Let Cloudflare Email Routing provision its required mail records. |
| `@` CAA / parent DS | No answer in public DNS queries | Recheck at the registrar and authoritative servers before cutover. If a DS record appears, follow Cloudflare's DNSSEC migration procedure. |
| `_dmarc` TXT | No public record observed | Do not infer that there is no mail policy elsewhere. Inventory before setting a policy. |
| `market` A/CNAME | No public record observed | Reserve for Marisela's Market via its dedicated CheetahCloud tunnel. |
| Web | `https://compassultra.com` redirects to `https://www.compassultra.com/`; `www` returns HTTP 200 from Vercel | Preserve redirect, certificate, site content, and Vercel project ownership. |

Public DNS does **not** reveal all hostnames, private forwarding aliases or their destination addresses, provider dashboards, or every verification record. Cloudflare's automatic DNS scan is also incomplete by design. Do not use the table as the sole source for migration.

## Required private inventory and no-go gates

1. Export or capture Namecheap **Advanced DNS > Host Records**, **Mail Settings**, **Redirect Email** aliases and catch-all, Dynamic DNS, URL redirects, DNSSEC, and any custom nameserver/delegation settings. Record each hostname, type, value, priority, TTL, and purpose. Keep forwarding destinations in a private operator record, outside GitHub. Check for mailboxes or outbound senders in addition to forwarding.
2. Inspect the Vercel project to confirm both domain attachments, actual A/CNAME values, ownership verification TXT records, redirects, and TLS status. Keep the current Vercel deployment active.
3. Inventory all other services and verification records, including TXT, CNAME, SRV, CAA, DKIM selectors, `_dmarc`, `_mta-sts`, `_smtp._tls`, `_acme-challenge`, subdomain NS delegations, and any wildcard. Ask each service owner to identify records that must persist. A verified unknown record is a **no-go**, not a record to discard.
4. Confirm the Cloudflare zone is in the intended account on its **free** plan and record the two Cloudflare-assigned nameservers. Cloudflare partial/CNAME setup requires a paid plan, so the free managed Tunnel hostname requires full zone delegation. Do not buy a plan.
5. Export a dated private copy of the Namecheap records and forwarding rules. Prepare a comparison sheet matching every old record to its Cloudflare equivalent or a documented, tested replacement. Store no credential or personal forwarding destination in this repository.
6. Check registrar DS/DNSSEC before switching. The current public DS query returned no record; confirm at the registrar. If DNSSEC is enabled, remove the old DS and wait for its TTL before nameserver change; re-enable DNSSEC using Cloudflare's new DS only after the migration is stable.

## Free forwarding replacement

Namecheap's free forwarding is tied to Namecheap BasicDNS/PremiumDNS/FreeDNS, so it is not a reliable service after changing authoritative nameservers. Cloudflare Email Routing offers free **inbound forwarding** to verified destination mailboxes; it is not a general mailbox or outbound SMTP replacement. Current Cloudflare limits are 200 routing rules per domain, 200 verified destinations per account, and 25 MiB per inbound message. Confirm the actual alias count and any catch-all fit those limits. If the domain sends mail, preserve its separate sender's SPF/DKIM/DMARC setup; do not assume routing alone covers sending.

Before delegation, add and verify each destination in Cloudflare, reproduce each alias and catch-all rule, and confirm rules and managed DNS records can be staged on a pending zone. Cloudflare Email Routing cannot onboard while competing Namecheap MX records remain in the **Cloudflare** zone: remove only those copied MX records there, then let Cloudflare create its MX, SPF and DKIM records. Leave Namecheap's current authoritative MX and forwarding rules unchanged. If Cloudflare will not allow complete routing setup and verification before activation, stop and arrange a controlled mail cutover with an owner available to test immediately; do not switch nameservers under an untested mail configuration. Check MTA-STS before replacing MX; if enforced, authorize both providers and let its cached policy expire first.

Test each alias and catch-all from an independent external sender, checking inbox/spam and message headers. Preserve the old Namecheap forwarding for cached old MX queries during propagation. A service that requires outbound mail or mailbox access needs its own verified free or existing provider solution before cutover; Cloudflare forwarding alone is insufficient.

## Staging and migration sequence

1. Create the Cloudflare zone without changing registrar nameservers. Import a reviewed record export with **proxy disabled** initially. Copy all website and service records exactly, except the mail records explicitly being replaced. Preserve verification records, CAA restrictions, wildcard, and delegated subdomains. Validate that there are no accidental Cloudflare-generated records or duplicate SPF entries.
2. Stage Email Routing as above. Save a private record of each rule's source alias and verified destination, and compare count and behavior with Namecheap. Keep both providers' routing configurations available throughout propagation.
3. Configure only the **dedicated CheetahCloud tunnel** for `market.compassultra.com`. Cloudflare DNS should route it to the tunnel's UUID target; the tunnel should forward to the verified CheetahCloud proxy/app origin. Do not reuse or edit CheetahLab or Pulse tunnels, DNS records, or service units. Set the app's `MARKET_ORIGIN` to `https://market.compassultra.com`, with its existing secure cookies, household auth, and private credentials preserved. Keep GitHub Pages buttons as they are until the public app passes checks.
4. Query the assigned Cloudflare nameservers directly for every copied record and all new Email Routing and tunnel records. Compare with the private inventory. Check Vercel domain verification and the apex-to-`www` redirect. Confirm no DS mismatch. No nameserver switch until every comparison and destination verification passes.
5. In a scheduled cutover with an owner available for mail tests, change only the registrar nameservers to the two assigned by Cloudflare. Do not change registration, Vercel project, or unrelated infrastructure. Watch the parent delegation and several recursive resolvers until they answer Cloudflare consistently. Keep both DNS configurations and forwarding routes active during the cache/propagation window.
6. Test `https://compassultra.com` redirect and `https://www.compassultra.com/` content/TLS; each mail alias and catch-all from an outside sender; verification-dependent services; and `https://market.compassultra.com` TLS, signed-out access denial, invited household sign-in, persistent data, and desktop/mobile flows. Only then update both GitHub Pages **Open the app** buttons to the working market URL and verify the buttons live. Keep Netlify disabled.
7. When the zone and mail have remained stable through propagation, re-enable DNSSEC if desired, using Cloudflare's DS values at the registrar. Retain the old DNS/forwarding snapshot for rollback. Do not remove Namecheap forwarding until cached old MX traffic has drained and delivery is confirmed.

## Rollback

Trigger rollback for missing required records, broken Vercel/TLS, unresolved tunnel or household-auth failure, or a failed forwarding test that cannot be fixed promptly in the active Cloudflare zone. First fix an individual Cloudflare record/rule when safe; reverting nameservers takes time and can leave clients split between providers.

If delegation must be reverted, ensure Namecheap's full saved zone and forwarding aliases are still active, restore any registrar DS state compatible with Namecheap, then set nameservers back to `dns1.registrar-servers.com` and `dns2.registrar-servers.com`. Keep the Cloudflare zone and Email Routing working during propagation for resolvers still caching Cloudflare NS. Check both authoritative providers and multiple recursive resolvers, website/TLS, external mail delivery to every alias, and critical verification services until caches expire. Do not repoint Pages to an unverified URL; if the app URL was already published and fails, restore the previously working Pages destination while service is recovered. Record the exact failure, time, and observed DNS answers.

## Sources

- [Namecheap free forwarding requirements](https://www.namecheap.com/support/knowledgebase/article.aspx/308/2214/how-to-set-up-free-email-forwarding/)
- [Cloudflare full DNS setup and scan limitations](https://developers.cloudflare.com/dns/zone-setups/full-setup/setup/)
- [Cloudflare DNS import/export](https://developers.cloudflare.com/dns/manage-dns-records/how-to/import-and-export/)
- [Cloudflare Email Routing setup](https://developers.cloudflare.com/email-service/get-started/route-emails/)
- [Cloudflare Email Routing migration and managed records](https://developers.cloudflare.com/email-service/configuration/domains/)
- [Cloudflare Email Service limits](https://developers.cloudflare.com/email-service/platform/limits/)
- [Cloudflare DNSSEC migration](https://developers.cloudflare.com/dns/zone-setups/full-setup/troubleshooting/)
- [Vercel custom domain configuration](https://vercel.com/docs/domains/set-up-custom-domain)
- [Cloudflare Tunnel DNS records](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/routing-to-tunnel/dns/)
