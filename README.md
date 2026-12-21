# Pocket Scanner

A document scanner that runs in the browser. It works on iPhone, Android (Samsung) and PC, and installs to the home screen like an app.

- **Scan:** take a photo or pick pictures. The page edges are found automatically, and you can drag the corners to adjust.
- **Clean up:** rotate, and choose a look: Original, Enhance, Document (removes shadows), Grayscale or B&W.
- **Multi-page:** add pages, reorder them and delete them.
- **Save as:** PDF, Word (.docx) or JPG pictures. Use Share to send to Photos, Files, AirDrop, WhatsApp or Drive, or Download.
- **PDF → editable Word:** turns a PDF that contains text into a Word file you can edit. Pages without text (scans) are kept as pictures; there's no OCR.
- **Link devices with a QR code:** no account and no email. Scan the QR code shown on your PC (or another phone) once. After that, the *Send to device* buttons send files straight across, device to device (WebRTC through the free PeerJS service). Both devices need the app open.
- **Private:** everything is processed and stored on your device. Scans are never uploaded to a server.

No build step and no dependencies: plain HTML, CSS and JavaScript modules.

## Run locally

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000. Phones need an HTTPS address to use the camera, so test on a phone through the hosted version.

## Put it online (HTTPS)

GitHub Pages hosts it for free. On a free GitHub plan, Pages only works for **public** repositories.

1. Settings → General → Danger Zone → Change visibility → **Public** (the repo only contains the app's code, no scans).
2. Settings → Pages → Source: **Deploy from a branch**, branch **main**, folder **/ (root)** → Save.
3. After about a minute, the app is at `https://wafa-lgtm.github.io/pocket-scanner/`.

Then open that link on each device. On iPhone: Safari → Share → **Add to Home Screen**. On Samsung: Chrome menu → **Install app** / **Add to Home screen**. On PC: Chrome/Edge → install icon in the address bar, or just bookmark it.

## Third-party code (in `vendor/`)

- [PDF.js](https://github.com/mozilla/pdf.js) 4.10 (Apache-2.0): reads PDFs for the Word converter
- [PeerJS](https://github.com/peers/peerjs) 1.5 (MIT): device-to-device transfer
- [jsQR](https://github.com/cozmo/jsQR) 1.4 (Apache-2.0): reads QR codes from the camera
- [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) 2.0 (MIT): draws QR codes
