# Star Sweets

## Homepage banner

Open **Home Page** in [Star Sweets Sanity Studio](https://star-sweets.sanity.studio/), replace the **Banner image**, and publish. This image controls the large homepage banner independently of the **Previous Orders and Baked Goods** gallery. The current banner photo has been copied into this field, so gallery changes will not replace it.

## Manage the gallery in Sanity

The [gallery](https://starsweets.co/gallery) loads published photos from [Sanity Studio](https://star-sweets.sanity.studio/). Instagram photos and reel covers are copied every four hours. Existing copies stay on the site if Instagram disconnects or an original post is deleted. Hide a photo in Sanity to remove it from the website.

### Imported posts

1. Open **Instagram Gallery**. Edit **Gallery description** to change the introduction.
2. Under **Post descriptions and visibility**, open a post to write its description, change the focus percentages, or turn on **Hide this post from the gallery**. To show it again, turn the switch off. Leave the Instagram link unchanged.
3. Drag entries to reorder the photos. Click **Publish**. New posts are added above existing imports. If a draft is open, new entries wait for the first check after the draft is published or discarded.

### Upload a photo without Instagram

1. Create a new entry under **Past Orders Gallery**. Upload an **Order Photo**, set its hotspot and add a **Caption**.
2. Under **Tags**, type `gallery-only` and press **Enter**. Check that it appears as a tag before publishing. The photo will appear only on the gallery page. Without the tag, a regular active order photo appears in the order picker and may appear on the homepage.
3. Leave **Active** on, choose a **Sort Order**, then **Publish**. Standalone photos appear above Instagram imports, lowest sort number first. To hide one, turn off **Active** and publish again. Keep the tag in place.

## Instagram connection for maintainers

The scheduled importer checks the newest 24 posts on `@star.sweets25`. It copies one image per post or carousel and a thumbnail for each reel to Sanity image assets. It keeps references in `instagramGalleryArchive` and merges links into `instagramGallerySettings`. Captions and temporary Instagram media URLs are never stored. The public page reads only published Sanity data. No API credentials are needed in the browser.

### 1. Get the Instagram token from Meta

1. Make sure `@star.sweets25` is an Instagram **Business or Creator** account. Sign in to [Meta for Developers](https://developers.facebook.com/apps/) with the Facebook or Meta account that will manage the developer app. This is the app administrator's sign-in; it does not have to be the `@star.sweets25` Instagram login.
2. Create a Meta app for the site and add the **Instagram API** use case or product. Choose **API setup with Instagram login**, sometimes labeled **Instagram business login**. Use **Standard Access** for `instagram_business_basic`; this gallery reads only your connected account's posts. Do not request Advanced Access for this use case.
3. If Meta's app dashboard requires an Instagram tester, go to **App Roles → Roles → Instagram Testers**, add `star.sweets25`, then sign in to that Instagram account in a browser and open [Apps and Websites](https://www.instagram.com/accounts/manage_access/) to accept the invitation under **Tester Invites**. If the phone app has no Tester Invites tab, use Safari on that phone and request the desktop website if needed. The account holder can do this on their own device; the app administrator and Instagram tester can be different accounts.
4. In the Instagram API setup's **Generate access tokens** section, choose **Add account** and sign in to `@star.sweets25`. Authorize the app to read that account's content.
5. Choose **Generate token** next to `@star.sweets25`. Copy the **Instagram User access token** when Meta displays it. Keep it private. See [Meta's Instagram API documentation](https://www.postman.com/meta/instagram/folder/6raa77c/instagram-api-with-instagram-login) for the login type and permission name.

If Meta asks for registered-business documents, check whether you selected **Business Verification** or **Advanced Access**. Those are not part of this one-account Instagram Login setup. If the standard setup itself blocks token generation, keep the exact wording of Meta's prompt so the requirement can be identified before changing the account or app.

### 2. Local development

Set `SANITY_PROJECT_ID` and `SANITY_DATASET` in `.env` and run `npm run dev`. Open `/gallery` for published photos or `/gallery?preview=1` for local layout placeholders. To run the same import manually, set `INSTAGRAM_ACCESS_TOKEN` and `SANITY_WRITE_TOKEN` for the intended dataset, then run `npm run gallery:sync`. This writes to Sanity. The production schedule runs independently.

### 3. Production schedules

In Vercel **Schedules**, `sync-instagram` runs every four hours. **Run Schedule** starts an immediate check. Logs include photo counts and whether a draft is delaying updates. On a failure, check the Instagram connection and Sanity asset upload permissions. The next run retries unsaved photos still in the feed.

### Automatic Instagram renewal

Vercel checks `/api/renew-instagram` daily at 09:00 UTC. The first renewal is due 45 days after the original token's issue date. Each successful renewal starts another 45-day interval. A failed attempt leaves the previous token in place and the next daily run retries.

Set these variables in Vercel **Production** before deploying:

- `INSTAGRAM_ACCESS_TOKEN` is the original long-lived token for `@star.sweets25`. Keep the same value in your local `.env` for `npm run gallery:sync`.
- `INSTAGRAM_TOKEN_ISSUED_AT` is the date Meta generated that token, in YYYY-MM-DD format.
- `CRON_SECRET` is a random secret for Vercel's scheduled requests. Generate it with `openssl rand -hex 32`.
- The site uses the existing Sanity project, dataset and `SANITY_WRITE_TOKEN` to read and update a private `instagramToken.*` document.

The server encrypts the refreshed token using a key derived from the original token. Keep the original environment value even after it expires. The scheduled importer and manual sync command read the renewed token automatically.

After deploying, open **Vercel → Schedules → renew-instagram** and click **Run Schedule**. Check the function logs for `scheduled` or `renewed` and the next due date. A 401 means the cron secret is missing or mismatched. For a 500, check the Sanity permissions, issue date and Meta connection. If Meta access expires or is revoked, generate a new long-lived token with `instagram_business_basic`, replace the original token and its issue date in Vercel, update the local token, and redeploy. A new token starts a separate renewal schedule.

## Cupcake inspiration in the order form

The cupcake picker uses **Past Orders Gallery** photos in Sanity, separate from the Instagram gallery. To add a photo, open a Past Orders Gallery entry (or create one), choose **Cupcakes** under **Show in order form for**, add a caption and photo, then publish. Photos without that choice stay in the cake picker. Until a cupcake photo is published, customers can still upload their own cupcake reference images.

An order can include up to three selected styles and five uploaded images for each of cakes and cupcakes. All uploaded reference images together must be 4 MB or smaller. Cupcake selections and uploads appear in the order document and both order emails.

## Order submission safeguards

The order form sends an idempotency key with each request and keeps it when the customer retries after an error. The API limits each visitor IP to five submission attempts per hour. Sanity stores the counter under a keyed hash of the IP, so the raw address is not saved in the counter document. A two-minute processing lease prevents simultaneous retries from uploading the same photos twice; if an upload stops partway through, the customer can retry after the lease expires. Successful new orders use private, dotted Sanity document IDs. The `orderSubmissionRate` and `orderSubmissionAttempt` documents are internal records and do not need Studio schema entries.
