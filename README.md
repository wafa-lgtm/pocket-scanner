# Pocket Scanner

A document scanner and converter that runs in the browser. It works on iPhone, Android (Samsung) and PC, and installs to the home screen like an app.

- **Scan:** take a photo or pick pictures. The page edges are found automatically, and you can drag the corners to adjust.
- **Scanning camera built in:** a live camera view with a frame shaped like what you scan (A4 page, ID card, opened passport, long receipt), on-screen hints, a short step-by-step guide for each type (the ? button) and a flashlight on phones that support it. If the camera can't start, the phone's own camera is used instead.
- **Many scans at once:** keep tapping the shutter, then tap Review to crop, change the look of one scan or all of them, remove or add more before saving.
- **Pick what you're scanning** (cards on the home screen, or the strip above the camera button):
  - **A4 document:** pages straightened to an exact A4 shape, sharp black text.
  - **Any paper:** notes, letters or any size of paper, keeping its own shape.
  - **ID card:** front, then back, placed on one A4 page at real card size (85.6 × 54 mm).
  - **Passport:** the photo page placed on A4 at real size (125 × 88 mm).
  - **Receipt:** long paper with crisp, high-contrast text.
  - **Photo:** pick a filter (Auto, Vivid, Warm, Cool, Matte, Mono, Noir) and save to Photos.
- **Clean up:** rotate, and choose a look: Original, Enhance, Document (removes shadows), Grayscale or B&W.
- **Multi-page:** add pages, reorder them and delete them.
- **Save as:** PDF, Word (.docx) or JPG pictures. Use Share to send to Photos, Files, AirDrop, WhatsApp or Drive, or Download.
- **Word → PDF:** turns a .docx file into a PDF that keeps the layout: fonts, tables, pictures, page breaks. The pages are stored as images, so text in that PDF can't be selected. Old .doc files need to be saved as .docx first.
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
- [docx-preview](https://github.com/VolodymyrBaydalka/docxjs) 0.4 (Apache-2.0) + [JSZip](https://github.com/Stuk/jszip) 3.10 (MIT): lay out Word files for Word → PDF
- [html2canvas](https://github.com/niklasvh/html2canvas) 1.4 (MIT): turns the laid-out pages into images
- [Plus Jakarta Sans](https://github.com/tokotype/PlusJakartaSans) (SIL Open Font License, see `fonts/OFL.txt`): the app's font
- [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) 2.0 (MIT): draws QR codes
