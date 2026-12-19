# Deploying KinCare to Cloudflare Pages

KinCare now includes Cloudflare Pages Functions under `functions/api/` matching every backend endpoint (`health`, `scan-bottle`, `scan-appointment-card`, and `transcribe-note`), plus `wrangler.toml` and `public/_headers`.

## 1. Export to GitHub
Push this repository to GitHub (from AI Studio's GitHub panel or git).

## 2. Connect to Cloudflare Pages
1. In the **Cloudflare Dashboard**, open **Workers & Pages → Create → Pages → Connect to Git**.
2. Select your repository and configure:
   - **Framework preset**: Vite
   - **Build command**: `npm run build`
   - **Build output directory**: `dist`
3. Under **Settings → Variables and Secrets**, add:
   - `GEMINI_API_KEY` (Type: **Secret**) — your Gemini API key.
4. Click **Save and Deploy**.

*(Or deploy directly from your machine with `npm run build && npx wrangler pages deploy dist --project-name kincare` and set the secret with `npx wrangler pages secret put GEMINI_API_KEY --project-name kincare`.)*

## 3. Authorize Your Cloudflare Domain in Firebase Auth
Because Google Sign-In still uses Firebase Authentication, add your Cloudflare domain (`your-app.pages.dev` and any custom domain) in:
- **Firebase Console → Authentication → Settings → Authorized domains → Add domain**

## 4. (Optional Future Step) Moving Data Off Firebase Too
Deploying to Cloudflare Pages moves hosting and the bottle/card scanner + voice transcription APIs to Cloudflare right away with zero data migration. If you later want to eliminate cross-domain Firebase calls completely (for example, to remove iOS Safari's privacy banner), you can migrate storage to **Cloudflare D1** (SQLite database), **R2** (pill/note photos and voice clips), and same-origin auth.
