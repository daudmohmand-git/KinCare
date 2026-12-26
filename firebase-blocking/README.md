# KinCare Invite-Only Sign-Up Blocking Function

This standalone Firebase Cloud Function blocks **any** uninvited person from creating a new Firebase Auth account (Google, Email/Password, Email Link, or Phone). It checks:

1. App owner (`daud@mohmand.com`)
2. `/approvedFamily` allowlist (email or phone, hashed with SHA-256)
3. Pending `/invites` (email or phone)

It lives in its own folder so Cloudflare Pages never tries to bundle it with `functions/`.

## Deploy Steps

1. Make sure you have the Firebase CLI installed and signed in:
   ```bash
   npm install -g firebase-tools
   firebase login
   ```
2. Install dependencies inside this folder:
   ```bash
   cd firebase-blocking
   npm install
   ```
3. Build and deploy the blocking function:
   ```bash
   npm run deploy
   ```
4. Enable the trigger in Firebase Console (if not auto-attached during deploy):
   - Go to **Firebase Console → Authentication → Settings → Blocking functions**
   - Under **Before account creation (`beforeUserCreated`)**, choose **`blockUninvitedSignups`** and click **Save**.

## Important Notes

- **Phone Auth SMS caveat:** Firebase sends the 6-digit SMS text *before* `beforeUserCreated` runs. To limit SMS abuse, keep **SMS region policy** set to **Allow: United States (US)**, set a tight daily limit under **Authentication → Usage / Sign-up quota**, and delete any test phone numbers once done testing.
- **No service account keys needed:** This function runs directly inside Google Cloud using Application Default Credentials.
- **Firestore database ID:** Explicitly targets `ai-studio-69fe64b7-91b2-4597-a63c-cc6b97a13f55` (not `(default)`).
