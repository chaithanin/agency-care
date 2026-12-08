# WhatsApp, Facebook and Instagram messages into Agency Care — owner steps

**Status 8 Dec 2026:** replies are switched on (`META_WA_REPLIES_ENABLED`, `META_DM_REPLIES_ENABLED`) and the saved
Pook_GTG token already has every permission messaging needs, so no new token is needed. The business is verified and the
app is published (steps 1-5 are done). No customer message has arrived from Meta yet. What is left: link the accounts
(step 6) and, for Facebook and Instagram, the webhook and App Review (step 7).

**Settings → Meta → Receive messages** shows where each channel stands, as Meta has it at that moment.

Agency Care already reads the WhatsApp Business accounts through the Pook_GTG system user.
Incoming messages need two more secrets and the webhook in the Meta app. Claude never sees either value.

The app used is "Claude API - Mar, Lov, Lum". Its WhatsApp webhook was verified with `messages` subscribed on 28 November.

## 1. Get the app secret

Meta for Developers → the app the **Pook_GTG** token was issued for → App settings → Basic → App secret → Show.

> Must be the secret of that same app. Once it is set, every Meta call carries `appsecret_proof`;
> a secret from another app makes the ad, Page and Instagram reads fail.

## 2. Create the two secrets (PowerShell, as it.manager.ctn@gmail.com)

The value is typed at a hidden prompt and written without a trailing newline.

```powershell
$env:CLOUDSDK_CORE_ACCOUNT = 'it.manager.ctn@gmail.com'
$t = New-TemporaryFile
$s = Read-Host 'Meta app secret' -AsSecureString
[IO.File]::WriteAllText($t, [Net.NetworkCredential]::new('', $s).Password)
gcloud secrets create agency-meta-app-secret --project gtg-crm-499607 --replication-policy automatic --data-file $t
$s = Read-Host 'Webhook verify word (make one up, 20+ letters)' -AsSecureString
[IO.File]::WriteAllText($t, [Net.NetworkCredential]::new('', $s).Password)
gcloud secrets create agency-meta-webhook-verify-token --project gtg-crm-499607 --replication-policy automatic --data-file $t
Remove-Item $t
```

Keep the verify word for step 4.

## 3. Tell Claude: "secrets created"

Claude redeploys (a revision reads secrets only when it starts), runs the 4 canary checks, then switches.
Settings → Meta should then show "App secret proof: On".

## 4. Webhook in the Meta app (after step 3 is live)

App → WhatsApp → Configuration → Webhook → Edit:

- Callback URL: `https://agency.chaithanin.com/api/meta/webhook`
- Verify token: the word from step 2
- Verify and save, then under Webhook fields subscribe **messages**

Optional, same callback: App → Webhooks → Page → subscribe **leadgen** (Lead Ads arrive at once instead of every 15 minutes).

## 5. Publish the app

App dashboard → Publish. Meta asks for these first:

- a privacy policy URL
- a user data deletion URL or instructions
- business verification for the business that owns the app

Until the app is published, the webhook receives only the dashboard's test events.

## 6. Link each WhatsApp account

Settings → Meta → Receive messages → **Link**, as an administrator. No token is handled by hand.

A number of that account must be enabled first (Settings → Meta → WhatsApp numbers). Today only the test number
+1 555-849-2514 is. "Other apps linked" names any other chat system that also gets the account's messages: look at it
before enabling a number customers write to, so the same customer is not answered twice.

Meta gives no status for the test number's account (8 December 2026: every try timed out), so its row says **Could not
check**. Link works all the same. The row then says **Link accepted**; a message to the number that reaches the Unified
Inbox is the proof.

## 7. Facebook and Instagram messages

Same callback URL and verify word as step 4:

- App → Webhooks → Page: subscribe **messages** and **message_echoes** (echoes are answers typed in Meta's own inbox)
- App → Webhooks → Instagram: subscribe **messages** (its echoes come with it)
- Each Page: Settings → Meta → Receive messages → **Link**. It adds messages to what the Page already sends (Lead Ads
  stay), and the Page's Instagram account comes with it

The app's own Messenger page asks for App Review of `pages_messaging`. Until Meta approves it, only messages from people
with a role on the app arrive. Before asking for it, add an app icon (1024 × 1024) and a category, and have the privacy
policy mention these messages.

## 8. Check

Send a message to the number, the Page or the Instagram account. It should appear in Online Sale → Unified Inbox within seconds.
Claude can confirm from the logs ("Meta webhook refused" = signature or secret problem).
