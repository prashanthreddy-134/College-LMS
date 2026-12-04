# Private course-material storage setup

This application uses an S3-compatible private bucket (Cloudflare R2 is supported) for course-material and resume objects. Do not use a public bucket or public development URL.

## 1. Create a private bucket and scoped credentials

1. Create a dedicated bucket for the LMS.
2. Disable public bucket access and do not enable a public custom domain for this bucket.
3. Create an S3 API token scoped to this bucket with object read, write and delete permissions. Do not use account-wide credentials.
4. Keep the access key and secret in the deployment platform's secret manager. Never commit them or paste them into chat.

## 2. Configure server environment

Set these server-side variables:

- `STORAGE_ENDPOINT`: provider's HTTPS S3 endpoint (for R2: `https://<ACCOUNT_ID>.r2.cloudflarestorage.com`)
- `STORAGE_BUCKET`: exact private bucket name
- `STORAGE_ACCESS_KEY_ID`: bucket-scoped access key ID
- `STORAGE_SECRET_ACCESS_KEY`: bucket-scoped secret
- `STORAGE_REGION`: `auto` for Cloudflare R2; otherwise the provider's region

The app intentionally fails closed for upload/download/purge operations when storage is not configured.

## 3. Configure exact-origin bucket CORS

Allow only the deployed LMS origin, for example `https://lms.college.edu`.

- Allowed methods: `PUT`, `HEAD`, `GET`
- Allowed request headers: `Content-Type`
- Exposed response headers: `Content-Length`, `Content-Type`
- Do not use `*` as the allowed origin.

Server-side promotion and deletion use authenticated presigned requests; the browser never receives the final object key.

## 4. Configure malware scanning

Use the supplied Debian-based Docker image or an equivalent host with ClamAV, Poppler, Tesseract (English language data), LibreOffice Writer/Impress and unzip installed. Image-only PDF/DOCX/PPTX OCR is bounded to ten pages, 100 DPI and 1600 px; Office conversion runs in a per-upload temporary LibreOffice profile. Ensure `freshclam` can refresh definitions and that the ClamAV database directory is writable by the service account. Verify the deployed definition date after every image rollout. If scanning or document validation fails, uploads are rejected and cannot be published.

## 5. Staging acceptance test

On a non-production bucket and test accounts, verify all of the following before production:

1. Teacher uploads a PDF, DOCX and PPTX; the browser receives only a short-lived staging PUT URL.
2. Server verifies object size/MIME, downloads it privately, scans it and validates its document structure.
3. Server promotes the exact scanned bytes to a different final key and verifies final size, MIME and SHA-256.
4. Replay the staging PUT URL after completion; confirm the student download still returns the verified final object. Confirm the staging cleanup worker removes any replayed staging object after its expiry window.
5. Verify unscannable and malformed files are rejected and cannot be published.
6. Verify only the assigned teacher/admin can manage materials; only enrolled students can see/download published current versions.
7. Verify replacement history, restore, soft deletion, 30-day retention purge, and backup/restore of metadata plus object data.
8. Confirm the bucket is not publicly readable and that CORS rejects every origin except the exact LMS origin.

The current code and automated tests cover the application workflow. A real provider-side test still requires the college's bucket, credentials, deployed origin and scanner environment. Keep the original institution database unchanged; test migrations on a verified copy first.
