# Jayvis 4U hub — setup guide (phone or iPad, no laptop needed)

The Jayvis 4U app (https://104jd.github.io/jayvish/) is a web page. A web page alone can't stay signed in to WhatsApp or keep Google sign-ins safe, so a small always-on server does that: the **hub**. You set it up once (about 30–40 minutes, easiest on the iPad). After that, every service is one tap in the app's **Connect** tab.

## What you need

| Item | Why |
|---|---|
| Render account | Runs the hub (paid Starter plan, about $7/month + $0.25 for the 1 GB disk) |
| Google Cloud project | Lets the hub use Gmail, Drive, Photos, YouTube, Contacts |
| Sarvam AI key | Hinglish / Indian-English speech recognition |
| Gemini key (free) | Understands natural sentences |
| LinkedIn app (optional) | Posting to LinkedIn |

The free Render plan sleeps after 15 minutes and wipes its files, which would unlink WhatsApp every time. That's why the paid Starter plan is used.

---

## Step 1 — Get the two voice keys (10 min)

1. Open **https://dashboard.sarvam.ai**, sign up, then go to **API Keys** and create a key. Copy it into Notes for now.
2. Open **https://aistudio.google.com/apikey**, sign in with Google, and tap **Create API key**. Copy it too.

(No Sarvam? A free **Groq** key from https://console.groq.com/keys also works for speech. It's a bit less accurate for Hinglish.)

## Step 2 — Start the hub on Render (5 min)

1. Open **https://render.com/deploy?repo=https://github.com/104JD/jayvish** and sign in with GitHub.
2. Render reads `render.yaml` and asks for a few values:
   1. **SETUP_PIN**: choose 6 or more digits you will remember (for example a date). You type this once on each device.
   2. **SARVAM_API_KEY** and **GEMINI_API_KEY**: paste the keys from Step 1.
   3. Leave the Google, LinkedIn and Groq values empty for now.
3. Tap **Apply** / **Deploy**. When it says **Live**, copy the address at the top (like `https://jayvis-hub-xxxx.onrender.com`). This is your **hub link**.

## Step 3 — Link your phone and iPad (1 min each)

1. Open Jayvis 4U and go to **Connect**.
2. Paste the hub link and tap **Hub kholo aur link karo**.
3. Type your SETUP_PIN. Jayvis opens again and shows **Hub linked ✓**.
4. Now **WhatsApp** works right away. Tap **Connect** on the WhatsApp tile:
   1. **On the phone that has WhatsApp**: type your number and tap **Code lo**. Then in WhatsApp go to **⋮ → Linked devices → Link a device → Link with phone number instead** and type the 8-letter code.
   2. **On the iPad**: choose the **QR** tab, then scan it from your phone (**WhatsApp → Linked devices → Link a device**).

   Your chats and contacts then sync in by themselves. This can take a few minutes the first time.

## Step 4 — Google: Gmail, Drive, Photos, YouTube, Contacts (15–20 min, once)

1. Open **https://console.cloud.google.com** and create a project named **Jayvis**.
2. Open **APIs & Services → Library** and turn on each of these five, one by one:
   1. Gmail API
   2. Google Drive API
   3. People API
   4. Photos Picker API
   5. YouTube Data API v3
3. Open **Google Auth Platform** (it may be called **OAuth consent screen**):
   1. App name **Jayvis 4U**, your email, audience **External**.
   2. Under **Audience**, tap **Publish app** (so the sign-in doesn't expire every 7 days).
4. Open **Clients → Create client → Web application**:
   1. Under **Authorized redirect URIs**, add: `https://YOUR-HUB-LINK/oauth/google/callback`
   2. Tap **Create** and copy the **Client ID** and **Client secret**.
5. In Render, open your hub, go to **Environment**, paste them into `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, and save (the hub restarts by itself).
6. In Jayvis, go to **Connect** and tap **Google ki sab services ek saath connect karo**. On Google's screen:
   1. You'll see "Google hasn't verified this app". This is normal for your own app: tap **Advanced → Go to Jayvis 4U**.
   2. Tick every box and tap **Continue**.

Use your personal Gmail for this. The PW work account may be blocked by the office's Google admin.

## Step 5 — LinkedIn (optional)

LinkedIn asks for a **Company Page** before it lets anyone make an app. Skip this step if you don't have one: Jayvis will still open LinkedIn with your post typed in, and you tap Post yourself.

1. Open **https://www.linkedin.com/developers/apps** → **Create app** and link it to your page.
2. Under **Products**, add **Sign In with LinkedIn using OpenID Connect** and **Share on LinkedIn**.
3. Under **Auth**, add the redirect URL: `https://YOUR-HUB-LINK/oauth/linkedin/callback`
4. Copy the Client ID and secret into Render (`LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET`), then tap **Connect** on the LinkedIn tile.

---

## How to use it

Tap the mic and talk normally. You don't need fixed words:

1. "Ajay ko bolo kal class 9 baje hai"
2. "hi to Riya"
3. "Shailja ma'am ko mail karo ki test paper bhej dijiye"
4. "Genetics notes Priya ke saath share karo"
5. "kiske naye WhatsApp aaye hain"

If two people have the same name, Jayvis shows both. Tap one, or say "pehla" or "doosra".

**Safety:** nothing is sent until you see the whole message (who it goes to and every word) and tap **✅ Haan, bhejo** or clearly say "haan". The hub itself refuses to send anything that wasn't shown to you first as a draft, and a draft expires after 15 minutes.

## What each service can and can't do

| Service | Jayvis can |
|---|---|
| WhatsApp | Read all synced chats and contacts; send after you confirm |
| Gmail | Read, search, reply, draft; send after you confirm |
| Drive | Find any file, rename, share after you confirm |
| Google Photos | Only photos you pick in Google's picker (Google stopped letting apps read the whole library in March 2025) |
| YouTube | Liked videos, subscriptions, search |
| LinkedIn | Post as you, after you confirm (LinkedIn doesn't give apps your messages or connections) |

## Important to know

1. **WhatsApp linking is unofficial.** It works like WhatsApp Web, but WhatsApp doesn't support it for apps, and accounts that use such tools can get restricted. Normal personal use like this is low-risk, but it isn't zero.
2. Your sign-ins are stored **encrypted** on the hub's private disk. Only devices that typed your PIN can use the hub.
3. **To unlink everything:** tap **Disconnect** on each tile. You can also remove "Jayvis 4U" at https://myaccount.google.com/permissions and in WhatsApp → Linked devices.
4. **Lost a device?** In Render, change `SETUP_PIN`. Every old device link stops working at once; link your own devices again with the new PIN.

## Timetable

The timetable still comes from your Apps Script backend. Paste its link and token under **More → Advanced**.
