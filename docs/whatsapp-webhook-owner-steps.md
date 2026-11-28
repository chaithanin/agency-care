# WhatsApp messages into Agency Care — owner steps

Agency Care already reads the WhatsApp Business accounts through the Pook_GTG system user.
Incoming messages need two more secrets and the webhook in the Meta app. Claude never sees either value.

**Status 28 Nov 2026:** steps 1–4 are done. The secrets went live on revision 01430-nip and the webhook is verified with `messages` subscribed.
The app used is "Claude API - Mar, Lov, Lum". It is still **Unpublished**, so Meta delivers only test events, not real messages.
Steps 5–7 remain and are on hold by the owner.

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

## 6. Subscribe the app to each WhatsApp Business account

Graph API Explorer, with the Pook_GTG token: `POST /<WABA id>/subscribed_apps` (once per WhatsApp account).
Today only the test number +1 555-849-2514 is switched on in Agency Care.

## 7. Check

Send a WhatsApp message to the test number. It should appear on the customer's WhatsApp tab within seconds.
Claude can confirm from the logs ("Meta webhook refused" = signature or secret problem).
